"""Snapshot, publish and restore a static site over host-key-verified SFTP."""
import argparse
import json
import os
from pathlib import Path, PurePosixPath
import stat
import paramiko


def files(directory):
    return sorted(p.relative_to(directory).as_posix() for p in directory.rglob('*') if p.is_file())


def walk(sftp, root, prefix=''):
    for entry in sftp.listdir_attr(str(root / prefix)):
        name = str(PurePosixPath(prefix) / entry.filename)
        if entry.filename in ('.', '..') or '/' in entry.filename:
            raise ValueError('Invalid remote filename')
        if stat.S_ISDIR(entry.st_mode):
            yield from walk(sftp, root, name)
        elif stat.S_ISREG(entry.st_mode):
            yield name
        else:
            raise ValueError(f'Unsupported remote file type: {name}')


def upload(sftp, root, directory):
    for name in files(directory):
        target = root / name
        parent = PurePosixPath('/')
        for part in target.parent.parts[1:]:
            parent /= part
            try:
                sftp.stat(str(parent))
            except FileNotFoundError:
                sftp.mkdir(str(parent))
        sftp.put(str(directory / name), str(target))


def restore(sftp, root, snapshot):
    # Delete only files introduced by this deployment, preserving unrelated files.
    old = set(files(snapshot / 'site'))
    introduced = set(json.loads((snapshot / 'planned-files.json').read_text())) - old
    upload(sftp, root, snapshot / 'site')
    for name in introduced:
        relative = PurePosixPath(name)
        if relative.is_absolute() or '..' in relative.parts:
            raise ValueError('Invalid snapshot path')
        try:
            sftp.remove(str(root / relative))
        except FileNotFoundError:
            pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['backup', 'publish', 'restore'])
    parser.add_argument('--source', type=Path, default=Path('bin/geijutsu-public'))
    parser.add_argument('--snapshot', type=Path, default=Path('bin/university-backup'))
    args = parser.parse_args()
    root = PurePosixPath('/public_html')
    client = paramiko.SSHClient()
    hostkeys = Path(os.environ['SFTP_KNOWN_HOSTS'])
    client.load_host_keys(str(hostkeys))
    client.set_missing_host_key_policy(paramiko.RejectPolicy())
    client.connect('www.geijutsu.tsukuba.ac.jp', username='bicycleparty',
                   password=os.environ['SFTP_PASSWORD'], look_for_keys=False,
                   allow_agent=False, timeout=30)
    try:
        with client.open_sftp() as sftp:
            if args.mode == 'backup':
                if args.snapshot.exists():
                    raise ValueError('Use a new snapshot directory')
                (args.snapshot / 'site').mkdir(parents=True)
                for name in walk(sftp, root):
                    target = args.snapshot / 'site' / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    sftp.get(str(root / name), str(target))
                (args.snapshot / 'planned-files.json').write_text(json.dumps(files(args.source)))
                print('Snapshot completed')
            elif args.mode == 'restore':
                restore(sftp, root, args.snapshot)
                print('Snapshot restored')
            else:
                if not (args.snapshot / 'planned-files.json').is_file():
                    raise ValueError('A completed snapshot is required')
                try:
                    upload(sftp, root, args.source)
                except Exception:
                    restore(sftp, root, args.snapshot)
                    raise
                print('Site published')
    finally:
        client.close()


if __name__ == '__main__':
    main()
