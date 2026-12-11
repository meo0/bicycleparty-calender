// Explicit command only: this test requires a disposable MySQL database.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (process.env.MYSQL_DATABASE !== 'integration') {
  throw new Error('Use the disposable MYSQL_DATABASE=integration only');
}

const db = require('../db');
const tables = require('../models/tables');
const { CalEvent } = require('../models/calEvent');
const { CalDaily } = require('../models/calDaily');
const { Area, Audience, DatesType, EventStatus } = require('../models/calConst');
const dt = require('../util/dateTime');
const { verifyDb } = require('../gcp/verify-db');

describe('MySQL 8.4 backend integration', () => {
  before(async () => {
    await db.initialize();
    await tables.createTables();
    await db.query('caldaily').del();
    await db.query('calevent').del();

    await db.query('calevent').insert({
      id: 2,
      name: 'つくば主催者',
      email: 'ride@example.com',
      title: 'Initial ride',
      tinytitle: 'Initial ride',
      audience: Audience.General,
      descr: '日本語と絵文字🚲のテスト',
      printdescr: '日本語と絵文字🚲のテスト',
      datestype: DatesType.OneDay,
      eventtime: '19:00:00',
      eventduration: 60,
      locname: 'つくば駅',
      area: Area.Portland,
      highlight: 0,
      hidden: 0,
      password: 'integration-secret',
    });
    await db.query('caldaily').insert({
      id: 2,
      pkid: 201,
      eventdate: db.toDate(dt.fromYMDString('2026-08-01')),
      eventstatus: EventStatus.Active,
      newsflash: 'テスト通知',
    });
  });

  after(async () => {
    if (db.query) await db.destroy();
  });

  it('initializes repeatedly and creates InnoDB tables', async () => {
    await tables.createTables();
    await verifyDb();
    const rows = await db.query('information_schema.TABLES')
      .select('ENGINE')
      .where('TABLE_SCHEMA', 'integration')
      .whereIn('TABLE_NAME', ['calevent', 'caldaily']);
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => row.ENGINE === 'InnoDB'));
  });

  it('round-trips utf8mb4 Japanese/emoji text and searches occurrences', async () => {
    const evt = await CalEvent.getByID(2);
    assert.ok(evt);
    evt.title = 'GCPつくば🚲統合テスト';
    await evt.storeChange();

    const updated = await CalEvent.getByID(2);
    assert.equal(updated.title, 'GCPつくば🚲統合テスト');

    const results = await CalDaily.getEventsBySearch(
      dt.fromYMDString('2026-07-01'),
      'つくば',
      10,
      0,
      false,
    );
    assert.ok(results.length > 0);
  });
});
