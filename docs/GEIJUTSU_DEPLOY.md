# geijutsu server build

The geijutsu deployment has a local build profile and a GitHub Actions workflow.
SFTP credentials are stored only in GitHub environment secrets.

## Build

From the repository root:

```sh
npm install
npm run build:geijutsu
```

The command rebuilds the complete static site in:

```text
bin/geijutsu-public/
```

The directory is ignored by Git and is replaced on every geijutsu build.

## Upload

Using SFTP, upload **the contents** of `bin/geijutsu-public/` to
`/public_html/`.

The remote layout must start like this:

```text
/public_html/
├── .htaccess
├── index.html
├── 404.html
├── addevent/
├── calendar/
├── events/
├── css/
├── js/
├── images/
└── ...
```

Do not upload the `geijutsu-public` directory itself. Make sure the SFTP
client includes the hidden `.htaccess` file.

## Environment separation

Normal local development is unchanged:

```sh
npm run dev
```

The geijutsu profile is defined by:

- `site/config/geijutsu/hugo.toml` for Hugo's public URL, base path, and the
  legacy calendar API URLs.
- `cal/.env.geijutsu` for the Vue/Vite base path, API URL, and event-image
  URL.
- `deploy/geijutsu/.htaccess` for Apache SPA routes.
- `tools/prepareGeijutsuBuild.js` for adapting legacy root-relative URLs in
  generated files and copying deployment-only files.

The browser accesses the static site from the university server and accesses
the API and event images directly from Railway. No Apache reverse proxy is
required.

## Automatic deployment

`.github/workflows/deploy-artwork.yml` builds and uploads the site when a commit
is pushed to `main`. It can also be started manually from the Actions tab.

Create a GitHub environment named `artwork-production` and add these environment
secrets:

- `SFTP_PASSWORD`: the password for the `bicycleparty` SFTP account.
- `SFTP_HOST_KEY`: the `known_hosts` entries returned by
  `ssh-keygen -F www.geijutsu.tsukuba.ac.jp` (without the comment lines).

The workflow uploads the generated files without deleting unrelated or stale
files already present under `/public_html/`.

## GCP backend and rollback

For GCP setup, branch deployments to the current university site, and restoring
a pre-deployment snapshot, see [GCP deployment](GCP_DEPLOY.md).

The SFTP workflow now snapshots the remote site before publishing and stores a
`university-backup` artifact for 30 days. An upload failure triggers a restore
attempt. Functional failures require selecting the snapshot run ID manually.

`DEPLOY_API_BASE_URL=https://YOUR_SERVICE.run.app/api/ npm run build:geijutsu`
sets the API and event-image URLs for both Hugo and Vue. Without an override,
the existing Railway configuration remains the default.

When repository variable `GCP_ENABLED=true`, the GCP workflow orchestrates main
deployments. The university workflow can still be called manually or reused.
