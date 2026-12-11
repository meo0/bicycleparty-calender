const db = require('../db');

const REQUIRED_TABLES = ['calevent', 'caldaily'];

async function verifyDb() {
  if (!db.query) throw new Error('Database not initialized');
  await db.query.raw('SELECT 1');
  for (const table of REQUIRED_TABLES) {
    if (!await db.query.schema.hasTable(table)) {
      throw new Error(`Missing table: ${table}`);
    }
  }
}

module.exports = { verifyDb };
