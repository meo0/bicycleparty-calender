const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { Writable, Readable } = require('node:stream');
const request = require('supertest');
const sinon = require('sinon');

const config = require('../config');
const emailer = require('../emailer');
const images = require('../gcp/storage');
const verifyDbModule = require('../gcp/verify-db');
const { createApp } = require('../gcp/server');
const testdb = require('./testdb');

describe('GCP configuration', () => {
  it('separates frontend links from API URLs, preserves subdirectory, honors PORT/socketPath, and applies Bicycle Party branding', () => {
    const env = {
      ...process.env,
      npm_lifecycle_event: '',
      NODE_ENV: 'production',
      PUBLIC_SITE_URL: 'https://www.geijutsu.tsukuba.ac.jp/~bicycleparty/',
      PUBLIC_API_URL: 'https://api.example.com/api/',
      PORT: '8080',
      NODE_PORT: '3090',
      MYSQL_SOCKET_PATH: '/cloudsql/project:region:database',
      MYSQL_ENGINE: 'InnoDB',
      SMTP_USER: 'ride@example.com',
    };
    const result = JSON.parse(execFileSync(process.execPath, ['-e', `
      const c = require('./config');
      console.log(JSON.stringify({
        editUrl: c.site.url('addevent', 'edit-1-secret'),
        eventsApi: c.site.url('api', 'events.php?startdate=2026-01-01'),
        icsApi: c.site.url('api', 'ics.php?event_id=42'),
        listen: c.site.listen,
        socketPath: c.db.connect.socketPath,
        engine: c.db.engine,
        siteName: c.site.name,
        support: c.email.support,
      }));
    `], { cwd: config.appPath, env, encoding: 'utf8' }));

    assert.deepEqual(result, {
      editUrl: 'https://www.geijutsu.tsukuba.ac.jp/~bicycleparty/addevent/edit-1-secret',
      eventsApi: 'https://api.example.com/api/events.php?startdate=2026-01-01',
      icsApi: 'https://api.example.com/api/ics.php?event_id=42',
      listen: 8080,
      socketPath: '/cloudsql/project:region:database',
      engine: 'InnoDB',
      siteName: 'Bicycle Party',
      support: 'ride@example.com',
    });
  });
});

describe('GCP API health, CORS, and upstream mounting', () => {
  const app = createApp();

  before(() => testdb.setupTestData());
  after(() => testdb.destroy());
  afterEach(() => sinon.restore());

  it('checks initialized database health', async () => {
    const res = await request(app).get('/healthz').expect(200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  it('reports database failure without revealing details', async () => {
    sinon.stub(verifyDbModule, 'verifyDb').rejects(new Error('private database credentials'));
    const res = await request(app).get('/healthz').expect(503);
    assert.deepEqual(res.body, { status: 'unavailable' });
    assert.ok(!res.text.includes('private'));
  });

  it('accepts a JSON preflight from the university origin', async () => {
    const res = await request(app)
      .options('/api/manage_event.php')
      .set('Origin', 'https://www.geijutsu.tsukuba.ac.jp')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type')
      .expect(204);
    assert.equal(res.headers['access-control-allow-origin'], '*');
    assert.ok(res.headers['access-control-allow-methods'].includes('POST'));
    assert.ok(res.headers['access-control-allow-headers'].includes('Content-Type'));
  });

  it('serves upstream API endpoints through the GCP wrapper', async () => {
    const res = await request(app)
      .get('/api/events.php')
      .query({ startdate: '2002-08-01', enddate: '2002-08-03' })
      .expect(200);
    assert.ok(Array.isArray(res.body.events));
    assert.equal(res.body.events.length, 2);
  });
});

describe('private GCS event images', () => {
  const app = createApp();
  const file = {};
  const originalBucket = config.image.bucket;
  let bucketStub;
  let saved;

  before(() => {
    config.image.bucket = 'test-only-bucket';
    bucketStub = sinon.stub(require('@google-cloud/storage').Storage.prototype, 'bucket')
      .returns({ file: sinon.stub().callsFake(name => { file.requestedName = name; return file; }) });
  });

  beforeEach(() => {
    saved = [];
    file.createWriteStream = () => new Writable({
      write(chunk, encoding, cb) { saved.push(chunk); cb(); },
    });
    file.getMetadata = async () => [{ contentType: 'image/png' }];
    file.createReadStream = () => Readable.from([Buffer.from('image-bytes')]);
  });

  after(() => {
    bucketStub.restore();
    config.image.bucket = originalBucket;
  });

  it('writes image bytes into a private bucket', async () => {
    await images.write('123.png', { buffer: Buffer.from('new-image'), mimetype: 'image/png' });
    assert.equal(file.requestedName, '123.png');
    assert.equal(Buffer.concat(saved).toString(), 'new-image');
  });

  it('serves a revision URL from the same underlying object without static site configuration', async () => {
    const res = await request(app).get('/eventimages/123-42.png').expect(200);
    assert.ok(res.headers['content-type'].includes('image/png'));
    assert.equal(res.body.toString(), 'image-bytes');
    assert.equal(file.requestedName, '123.png');
  });

  it('maps missing objects to 404', async () => {
    file.getMetadata = async () => { throw Object.assign(new Error('missing'), { code: 404 }); };
    await request(app).get('/eventimages/123.png').expect(404);
  });

  it('rejects unsupported names and types', async () => {
    for (const name of ['../secret.png', '123.svg', '123.png?secret', '/123.png']) {
      assert.equal(images.objectName(name), null);
    }
    await request(app).get('/eventimages/123.svg').expect(404);
  });

  it('propagates upload failure', async () => {
    file.createWriteStream = () => new Writable({
      write(chunk, encoding, cb) { cb(new Error('storage unavailable')); },
    });
    await assert.rejects(
      () => images.write('123.png', { buffer: Buffer.from('data'), mimetype: 'image/png' }),
      { message: 'storage unavailable' },
    );
  });

  it('reports storage failure as a server error', async () => {
    file.getMetadata = async () => { throw Object.assign(new Error('unavailable'), { code: 503 }); };
    await request(app).get('/eventimages/123.png').expect(500);
  });
});

describe('Resend delivery', () => {
  let send;
  let originalKey;
  let originalProduction;

  beforeEach(() => {
    originalKey = config.resendApiKey;
    originalProduction = config.production;
    config.resendApiKey = `test-only-${Math.random()}`;
    config.production = true;
    send = sinon.stub();
    sinon.stub(require('resend'), 'Resend').returns({ emails: { send } });
  });

  afterEach(() => {
    sinon.restore();
    config.resendApiKey = originalKey;
    config.production = originalProduction;
  });

  it('reports Resend API during initMail', async () => {
    assert.equal(await emailer.initMail(), 'Resend API');
  });

  it('rejects a resolved Resend API error', async () => {
    send.resolves({ data: null, error: { name: 'validation_error', message: 'private info' } });
    await assert.rejects(
      () => emailer.sendMail({ from: 'sender@example.com', to: 'recipient@example.com' }),
      { message: 'Email delivery failed: validation_error' },
    );
  });

  it('sends replyTo and never logs editing secrets in production', async () => {
    send.resolves({ data: { id: 'message-id' }, error: null });
    const log = sinon.stub(console, 'log');
    await emailer.sendMail(
      { from: 'sender@example.com', to: 'recipient@example.com', replyTo: 'support@example.com' },
      'edit-secret',
    );
    assert.equal(send.firstCall.args[0].replyTo, 'support@example.com');
    assert.ok(!JSON.stringify(log.args).includes('edit-secret'));
  });
});
