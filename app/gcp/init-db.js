const db = require('../db');
const tables = require('../models/tables');
const { verifyDb } = require('./verify-db');

(async () => {
  try {
    await db.initialize();
    await tables.createTables();
    await verifyDb();
    console.log('Database initialized');
  } catch (err) {
    console.error('Database initialization failed:', err.message);
    process.exitCode = 1;
  } finally {
    if (db.query) await db.destroy();
  }
})();
