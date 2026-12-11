const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const config = require('../config');

// Legacy revision URLs map to the latest image, matching the existing Nginx setup.
function objectName(value) {
  if (!/^[A-Za-z0-9_]+(?:-\d+)?\.(?:jpg|jpeg|png|gif)$/.test(value)) return null;
  return value.replace(/^(\d+)-\d+(\.[a-z]+)$/, '$1$2');
}

let cachedBucketName;
let bucket;
function getBucket() {
  if (!bucket || cachedBucketName !== config.image.bucket) {
    cachedBucketName = config.image.bucket;
    bucket = new (require('@google-cloud/storage').Storage)().bucket(config.image.bucket);
  }
  return bucket;
}

module.exports = {
  objectName,

  async write(name, file) {
    if (objectName(name) !== name) throw new Error('Invalid image name');
    if (config.image.bucket) {
      const target = getBucket().file(name);
      const source = file.buffer
        ? Readable.from([file.buffer])
        : file.path
          ? fs.createReadStream(file.path)
          : null;
      if (!source) throw new Error('Image has no data');
      await pipeline(
        source,
        target.createWriteStream({ resumable: false, metadata: { contentType: file.mimetype } }),
      );
      return;
    }

    await fs.promises.mkdir(config.image.dir, { recursive: true });
    if (file.path) await fs.promises.rename(file.path, path.join(config.image.dir, name));
    else if (file.buffer) await fs.promises.writeFile(path.join(config.image.dir, name), file.buffer);
    else throw new Error('Image has no data');
  },

  async serve(req, res, next) {
    const name = objectName(req.params.filename);
    if (!name) return res.sendStatus(404);
    try {
      if (!config.image.bucket) {
        return res.sendFile(path.join(config.image.dir, name), err => {
          if (err && !res.headersSent) {
            if (err.code === 'ENOENT' || err.status === 404) res.sendStatus(404);
            else next(err);
          }
        });
      }
      const file = getBucket().file(name);
      const [metadata] = await file.getMetadata();
      res.type(metadata.contentType || 'application/octet-stream');
      res.set('Cache-Control', 'public, max-age=0, must-revalidate');
      await pipeline(file.createReadStream(), res);
    } catch (err) {
      if (res.headersSent) return res.destroy();
      if (Number(err.code) === 404) return res.sendStatus(404);
      next(err);
    }
  },
};
