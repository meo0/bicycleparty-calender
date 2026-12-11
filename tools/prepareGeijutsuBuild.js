const { copyFile, readdir, readFile, writeFile } = require('node:fs/promises');
const assert = require('node:assert/strict');
const path = require('node:path');

const repositoryRoot = path.resolve(__dirname, '..');
const outputDir = path.join(repositoryRoot, 'bin', 'geijutsu-public');
const deploymentDir = path.join(repositoryRoot, 'deploy', 'geijutsu');
const basePath = '/~bicycleparty/';
const productionOrigin = 'https://www.geijutsu.tsukuba.ac.jp';
const viteAssetsDir = path.join(outputDir, 'events', 'assets');

const textExtensions = new Set([
  '.css', '.html', '.js', '.json', '.map', '.svg', '.webmanifest', '.xml',
]);

const internalRoots = [
  '404', 'addevent', 'admin', 'api', 'archive', 'bike-summer-calendar',
  'calendar', 'calgrid', 'css', 'docs', 'eventimages', 'events', 'extras',
  'favicon\\.', 'images', 'img', 'index\\.xml', 'js', 'lib', 'pages',
  'playbooks', 'sitemap\\.xml', 'socialapi',
].join('|');

const quotedRootPath = new RegExp(
  "([\\\"'`])/(?!/|~bicycleparty(?:/|$))(?=(?:" + internalRoots + ")(?![A-Za-z0-9._-]))",
  'g',
);
const unquotedCssRootPath = new RegExp(
  `(url\\(\\s*)/(?!/|~bicycleparty(?:/|$))(?=(?:${internalRoots})(?![A-Za-z0-9._-]))`,
  'g',
);
const unprefixedProductionUrl = new RegExp(
  `https://www\\.geijutsu\\.tsukuba\\.ac\\.jp/(?!~bicycleparty(?:/|$))(?=(?:${internalRoots})(?![A-Za-z0-9._-]))`,
  'g',
);

let changedFiles = 0;
let replacementCount = 0;

async function visit(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (filename === viteAssetsDir) continue;
      await visit(filename);
    } else if (textExtensions.has(path.extname(entry.name))) {
      await prefixInternalUrls(filename);
    }
  }
}

async function prefixInternalUrls(filename) {
  const original = await readFile(filename, 'utf8');
  let replacements = 0;

  let updated = original.replace(quotedRootPath, (match, quote) => {
    replacements += 1;
    return `${quote}${basePath}`;
  });
  updated = updated.replace(unquotedCssRootPath, (match, prefix) => {
    replacements += 1;
    return `${prefix}${basePath}`;
  });
  updated = updated.replace(unprefixedProductionUrl, () => {
    replacements += 1;
    return `${productionOrigin}${basePath}`;
  });

  if (updated !== original) {
    await writeFile(filename, updated);
    changedFiles += 1;
    replacementCount += replacements;
  }
}

async function prepareManifest() {
  const filename = path.join(outputDir, 'events', 'manifest.json');
  const manifest = JSON.parse(await readFile(filename, 'utf8'));
  manifest.start_url = `${productionOrigin}${basePath}events/`;
  manifest.scope = `${basePath}events/`;
  await writeFile(filename, `${JSON.stringify(manifest, null, 2)}\n`);
}

async function validateBuild() {
  const home = await readFile(path.join(outputDir, 'index.html'), 'utf8');
  const events = await readFile(path.join(outputDir, 'events', 'index.html'), 'utf8');
  const assetNames = await readdir(viteAssetsDir);
  const bundleName = assetNames.find((name) => name.endsWith('.js'));
  assert(bundleName, 'Vite JavaScript bundle was not generated');

  const bundle = await readFile(path.join(viteAssetsDir, bundleName), 'utf8');
  assert(
    home.includes(`${productionOrigin}${basePath}`),
    'Hugo output is missing the geijutsu base URL',
  );
  assert(
    events.includes(`${basePath}events/assets/`),
    'Vite assets are missing the geijutsu base path',
  );
  assert(
    bundle.includes(process.env.VITE_API_BASE_URL || 'https://genuine-delight-production-a46d.up.railway.app/api/'),
    'Vite bundle is missing the configured API URL',
  );
  const legacyConfig = await readFile(path.join(outputDir, 'js/cal/config.min.js'), 'utf8');
  assert(legacyConfig.includes(process.env.VITE_API_BASE_URL || 'https://genuine-delight-production-a46d.up.railway.app/api/'), 'Hugo is missing the configured API URL');
  assert(bundle.includes('path:"/events/"'), 'Vue Router routes were not generated');
  assert(
    !bundle.includes(`path:"${basePath}events/"`),
    'Vue Router route contains the base path twice',
  );
  for (const root of ['images', 'pages', 'calendar', 'addevent']) {
    assert(!bundle.includes(`href:"/${root}`), `Vite bundle has a root-relative ${root} link`);
  }
}

async function main() {
  await visit(outputDir);
  await prepareManifest();
  await copyFile(path.join(deploymentDir, '.htaccess'), path.join(outputDir, '.htaccess'));
  await copyFile(path.join(outputDir, '404', 'index.html'), path.join(outputDir, '404.html'));

  await validateBuild();
  console.log(
    `Prepared geijutsu build: ${replacementCount} URLs updated in ${changedFiles} files.`,
  );
  console.log(`Upload the contents of ${outputDir} to /public_html/.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
