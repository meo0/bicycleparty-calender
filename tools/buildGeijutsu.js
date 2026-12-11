const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const defaults = Object.fromEntries(fs.readFileSync(path.join(__dirname, '../cal/.env.geijutsu'), 'utf8')
  .split('\n').filter(line => line && !line.startsWith('#')).map(line => {
    const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1)];
  }));
const apiBase = process.env.DEPLOY_API_BASE_URL || defaults.VITE_API_BASE_URL;
const imagesBase = process.env.DEPLOY_IMAGES_BASE_URL || new URL('../eventimages/', apiBase).toString();
for (const value of [apiBase, imagesBase]) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !value.endsWith('/')) throw new Error('Deployment URLs must be HTTPS with a trailing slash');
}
const env = { ...process.env,
  VITE_API_BASE_URL: apiBase, VITE_EVENT_IMAGES_BASE_URL: imagesBase,
  HUGO_PARAMS_DEPLOYMENT_APIBASEURL: apiBase,
  HUGO_PARAMS_DEPLOYMENT_EVENTIMAGESBASEURL: imagesBase,
};
for (const [command, args] of [
  ['npm', ['run', 'build:hugo:geijutsu']],
  ['npm', ['run', 'build:vite:geijutsu']],
  [process.execPath, [path.join(__dirname, 'prepareGeijutsuBuild.js')]],
]) {
  const result = spawnSync(command, args, { env, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
}
