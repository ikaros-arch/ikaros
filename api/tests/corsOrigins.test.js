// Tests for the CORS allow-list read from CORS_ALLOWED_ORIGINS (#117).
// Node's built-in test runner:  npm test  (node --test)
//
// This file is byte-identical between api/ and mediaserver/; the "copies in
// sync" test below fails if they ever drift.

'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const cors = require('cors');

const { parseOrigins, corsDelegateFor } = require('../corsOrigins');

function get(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/', headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('parseOrigins', () => {
  test('splits, trims and drops empty entries', () => {
    assert.deepStrictEqual(
      parseOrigins(' https://a.example , ,http://10.0.0.5:3000,'),
      ['https://a.example', 'http://10.0.0.5:3000'],
    );
  });

  test('strips a trailing slash, which a browser never sends in Origin', () => {
    assert.deepStrictEqual(parseOrigins('https://a.example/'), ['https://a.example']);
  });

  test('unset or empty gives an empty list', () => {
    assert.deepStrictEqual(parseOrigins(undefined), []);
    assert.deepStrictEqual(parseOrigins(''), []);
  });
});

describe('corsDelegateFor', () => {
  let server;
  let port;

  before(async () => {
    const app = express();
    app.use(cors(corsDelegateFor(parseOrigins('https://allowed.example/'))));
    app.get('/', (req, res) => res.send('ok'));
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(() => server.close());

  test('a listed origin is reflected', async () => {
    const res = await get(port, { Origin: 'https://allowed.example' });
    assert.strictEqual(res.headers['access-control-allow-origin'], 'https://allowed.example');
  });

  test('an unlisted origin gets no CORS header', async () => {
    const res = await get(port, { Origin: 'https://other.example' });
    assert.strictEqual(res.headers['access-control-allow-origin'], undefined);
  });

  test('matching is exact: a lookalike host is not allowed', async () => {
    const res = await get(port, { Origin: 'https://allowed.example.evil.test' });
    assert.strictEqual(res.headers['access-control-allow-origin'], undefined);
  });

  test('an empty list allows no origin', async () => {
    const delegate = corsDelegateFor(parseOrigins(''));
    const result = await new Promise((resolve) =>
      delegate({ header: () => 'https://allowed.example' }, (err, opts) => resolve(opts)));
    assert.strictEqual(result.origin, false);
  });
});

// --- guard against the two copies drifting ---------------------------------

describe('corsOrigins copies stay in sync', () => {
  test('api/ and mediaserver/ copies of corsOrigins.js and its test are byte-identical', () => {
    const repoRoot = path.join(__dirname, '..', '..');
    for (const rel of ['corsOrigins.js', path.join('tests', 'corsOrigins.test.js')]) {
      const a = fs.readFileSync(path.join(repoRoot, 'api', rel));
      const b = fs.readFileSync(path.join(repoRoot, 'mediaserver', rel));
      assert.ok(a.equals(b), `api/${rel} and mediaserver/${rel} have drifted — keep them identical`);
    }
  });
});
