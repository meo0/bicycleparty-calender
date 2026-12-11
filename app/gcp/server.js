/**
 * Cloud Run / GCP entrypoint wrapping upstream appEndpoints without modifying
 * upstream app.js or appEndpoints.js.
 */
const express = require('express');
const config = require('../config');
const db = require('../db');
const tables = require('../models/tables');
const { initMail } = require('../emailer');
const appEndpoints = require('../appEndpoints');
const images = require('./storage');
const verifyDbModule = require('./verify-db');

function createApp() {
  const app = express();
  app.set('trust proxy', true);

  app.use((req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Api-Version');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.get('/healthz', async (req, res) => {
    try {
      await verifyDbModule.verifyDb();
      res.json({ status: 'ok' });
    } catch (_) {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.get('/eventimages/:filename', images.serve);

  app.use(appEndpoints);

  app.use((err, req, res, next) => {
    if (!res.headersSent) res.sendStatus(500);
    console.error(config.production ? 'Request failed' : err.stack || err);
  });

  return app;
}

async function start() {
  if (config.production) {
    // Prevent upstream console.debug calls from writing secret edit URLs to Cloud Logging.
    console.debug = () => {};
  }

  const app = createApp();
  await db.initialize();
  if (config.autoInitializeDb) {
    await tables.createTables();
  } else {
    await verifyDbModule.verifyDb();
  }

  await initMail().then(hostName => {
    console.log('okay: verified email host', hostName);
  }).catch(e => {
    console.error('failed mail verification because', e.toString());
  }).finally(() => {
    console.log('and emails will log to', config.email.logfile || 'console');
  });

  const port = config.site.listen;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`${config.site.name} listening at ${config.site.url()}`);
    app.emit('ready');
  });

  const shutdown = () => {
    const deadline = setTimeout(() => process.exit(1), 9000);
    deadline.unref();
    server.close(async () => {
      try {
        if (db.query) await db.destroy();
      } finally {
        process.exit(0);
      }
    });
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return server;
}

if (require.main === module) {
  start().catch(async err => {
    console.error(config.production ? 'Startup failed' : err);
    process.exitCode = 1;
    if (db.query) {
      try {
        await db.destroy();
      } catch (_) {}
    }
  });
}

module.exports = { createApp, start };
