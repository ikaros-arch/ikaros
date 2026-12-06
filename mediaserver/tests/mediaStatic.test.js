// Tests for the media allow-list (#49). Node's built-in runner:  npm test

'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const { createMediaStatic, parseMediaDirs } = require('../mediaStatic');

function get(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('parseMediaDirs', () => {
  test('splits, trims and drops empty entries', () => {
    assert.deepStrictEqual(parseMediaDirs(' iiif, Document ,,3D '), ['iiif', 'Document', '3D']);
  });
  test('rejects nested paths, dot and dot-dot', () => {
    assert.deepStrictEqual(parseMediaDirs('a/b,.,..,.hidden,ok'), ['ok']);
  });
  test('empty or unset gives no folders', () => {
    assert.deepStrictEqual(parseMediaDirs(''), []);
    assert.deepStrictEqual(parseMediaDirs(undefined), []);
  });
});

describe('createMediaStatic', () => {
  let root, outside, server, port;

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-'));
    for (const [rel, content] of [
      ['iiif/bag/photo.jpg', 'PHOTO'],
      ['iiif/.secret', 'DOTFILE'],
      ['Document/a b.pdf', 'PDF'],
      ['backups/backup.log', 'BACKUP-LOG'],
      ['postgres/PG_VERSION', '16'],
    ]) {
      fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), content);
    }
    // Symlinks (#49): express.static follows them, so each must be judged by
    // where it leads, not by the folder it sits in.
    outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'OUTSIDE');
    fs.symlinkSync(path.join(root, 'backups'), path.join(root, 'iiif', 'linkdir'));
    fs.symlinkSync('../../backups/backup.log', path.join(root, 'iiif', 'bag', 'link.log'));
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'iiif', 'abs.txt'));
    fs.symlinkSync(path.join(root, 'Document', 'a b.pdf'), path.join(root, 'iiif', 'other.pdf'));
    fs.symlinkSync('photo.jpg', path.join(root, 'iiif', 'bag', 'same.jpg'));
    fs.mkdirSync(path.join(outside, 'media'));
    fs.writeFileSync(path.join(outside, 'media', 'm.jpg'), 'LINKED-MEDIA');
    fs.symlinkSync(path.join(outside, 'media'), path.join(root, 'linked'));

    const app = express();
    app.use(createMediaStatic({ root, dirs: ['iiif', 'Document', 'linked'] }));
    app.get('/health', (req, res) => res.send('ok')); // a later route still reachable
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  test('serves a file in an allowed folder', async () => {
    const r = await get(port, '/iiif/bag/photo.jpg');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body, 'PHOTO');
  });

  test('serves an encoded name in an allowed folder', async () => {
    const r = await get(port, '/Document/a%20b.pdf');
    assert.strictEqual(r.status, 200);
  });

  for (const p of [
    '/backups/backup.log',
    '/postgres/PG_VERSION',
    '/iiif/../backups/backup.log',
    '/iiif/%2e%2e/backups/backup.log',
    '/iiif%2F..%2Fbackups%2Fbackup.log',
    '/Document/..%2F..%2Fbackups/backup.log',
  ]) {
    test(`refuses ${p}`, async () => {
      const r = await get(port, p);
      assert.strictEqual(r.status, 404);
      assert.ok(!r.body.includes('BACKUP-LOG'));
    });
  }

  test('refuses dotfiles inside an allowed folder', async () => {
    const r = await get(port, '/iiif/.secret');
    assert.notStrictEqual(r.status, 200);
    assert.ok(!r.body.includes('DOTFILE'));
  });

  for (const [p, leaked] of [
    ['/iiif/linkdir/backup.log', 'BACKUP-LOG'], // folder link to a refused folder
    ['/iiif/bag/link.log', 'BACKUP-LOG'], // relative file link climbing out
    ['/iiif/abs.txt', 'OUTSIDE'], // absolute link out of the media root
    ['/iiif/other.pdf', 'PDF'], // link into another allowed folder: still outside its own
  ]) {
    test(`refuses symlink ${p}`, async () => {
      const r = await get(port, p);
      assert.strictEqual(r.status, 404);
      assert.ok(!r.body.includes(leaked));
    });
  }

  test('serves a symlink that stays inside its folder', async () => {
    const r = await get(port, '/iiif/bag/same.jpg');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body, 'PHOTO');
  });

  test('serves an allowed folder that is itself a symlink', async () => {
    const r = await get(port, '/linked/m.jpg');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body, 'LINKED-MEDIA');
  });

  test('missing file in an allowed folder gives 404', async () => {
    const r = await get(port, '/iiif/nope.jpg');
    assert.strictEqual(r.status, 404);
  });

    test('malformed encoding gives 400', async () => {
    const r = await get(port, '/iiif/%E0%A4%A');
    assert.strictEqual(r.status, 400);
  });

  test('non-media requests fall through to later routes', async () => {
    const r = await get(port, '/health');
    assert.strictEqual(r.body, 'ok');
  });

  test('with no folders configured, nothing is served', async () => {
    const app = express();
    app.use(createMediaStatic({ root, dirs: [] }));
    const s = http.createServer(app);
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    const r = await get(s.address().port, '/iiif/bag/photo.jpg');
    s.close();
    assert.strictEqual(r.status, 404);
  });
});
