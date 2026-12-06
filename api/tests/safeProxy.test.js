// Tests for the hardened /redirect proxy guard (#44). Node's built-in test
// runner, no extra deps:  npm test  (node --test)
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

const {
  createSafeRedirectProxy,
  validateTargetUrl,
  TargetError,
} = require('../safeProxy');

// --- helpers ---------------------------------------------------------------

function listen(server, host = '127.0.0.1') {
  return new Promise((resolve) => server.listen(0, host, () => resolve(server.address().port)));
}

function get(port, pathAndQuery, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathAndQuery, method, headers }, (res) => {
      let body = '';
      const done = () => resolve({ status: res.statusCode, body, headers: res.headers });
      res.on('data', (c) => (body += c));
      res.on('end', done);
      res.on('aborted', done); // upstream cut off mid-body
      res.on('error', done);
    });
    req.on('error', reject);
    req.end();
  });
}

// --- URL / scheme validation (unit) ----------------------------------------

describe('validateTargetUrl', () => {
  for (const bad of ['', undefined, 'file:///etc/passwd', 'gopher://x', 'ftp://h/f', 'notaurl', '/relative']) {
    test(`rejects ${JSON.stringify(bad)}`, () => assert.throws(() => validateTargetUrl(bad), TargetError));
  }
  for (const ok of ['http://example.com', 'https://example.com/a?b=c']) {
    test(`accepts ${ok}`, () => assert.doesNotThrow(() => validateTargetUrl(ok)));
  }
});

// --- live middleware: the strict (production) instance ---------------------

describe('/redirect — strict instance (SSRF reproduction + input checks)', () => {
  const SECRET = 'INTERNAL-ONLY-SECRET';
  let internal, internalPort, app, port;

  before(async () => {
    internal = http.createServer((req, res) => res.end(`[internal ${req.url}] ${SECRET}`));
    internalPort = await listen(internal);

    const e = express();
    e.use('/redirect', createSafeRedirectProxy()); // default filter: block all non-public
    app = http.createServer(e);
    port = await listen(app);
  });

  after(() => {
    internal.close();
    app.close();
  });

  test('A) ?url= at an internal host is refused (403), secret not leaked', async () => {
    const r = await get(port, `/redirect/?url=http://127.0.0.1:${internalPort}/admin`);
    assert.strictEqual(r.status, 403);
    assert.ok(!r.body.includes(SECRET));
  });

  test('B) X-Target-URL header at an internal host is refused (403)', async () => {
    const r = await get(port, '/redirect/', { 'X-Target-URL': `http://127.0.0.1:${internalPort}/` });
    assert.strictEqual(r.status, 403);
    assert.ok(!r.body.includes(SECRET));
  });

  test('DNS rebinding: a name that resolves to loopback is refused at connect time', async () => {
    // `localhost` resolves to 127.0.0.1 / ::1; the agent refuses it when dialling.
    const r = await get(port, `/redirect/?url=http://localhost:${internalPort}/`);
    assert.strictEqual(r.status, 403);
    assert.ok(!r.body.includes(SECRET));
  });

  test('IPv4-mapped IPv6 loopback literal is refused (403)', async () => {
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://[::ffff:127.0.0.1]:${internalPort}/`)}`);
    assert.strictEqual(r.status, 403);
  });

  test('cloud-metadata address is refused (403)', async () => {
    const r = await get(port, '/redirect/?url=http://169.254.169.254/latest/meta-data/');
    assert.strictEqual(r.status, 403);
  });

  test('the 403 body does not disclose the resolved IP', async () => {
    const r = await get(port, '/redirect/?url=http://169.254.169.254/');
    assert.ok(!/169\.254/.test(r.body), `leaked address in: ${r.body}`);
  });

  test('a non-http scheme is refused (400)', async () => {
    const r = await get(port, '/redirect/?url=file:///etc/passwd');
    assert.strictEqual(r.status, 400);
  });

  test('a non-GET/HEAD method is refused (405) with Allow', async () => {
    const r = await get(port, '/redirect/?url=http://example.com/', {}, 'POST');
    assert.strictEqual(r.status, 405);
    assert.match(String(r.headers.allow), /GET/);
  });

  test('a missing target is refused (400)', async () => {
    const r = await get(port, '/redirect/');
    assert.strictEqual(r.status, 400);
  });
});

// --- live middleware: permissive instance (happy path + hardening) ---------

describe('/redirect — permissive instance (loopback allowed)', () => {
  let upstream, upstreamPort, app, port;
  let lastReq = null;

  function startUpstream(handler) {
    return (req, res) => {
      lastReq = { url: req.url, method: req.method, headers: { ...req.headers } };
      handler(req, res);
    };
  }

  // Allow loopback so the test server stands in for a reachable public host.
  const filter = { allowIPAddressList: ['127.0.0.1', '::1'] };

  async function withUpstream(handler, extraOpts = {}) {
    upstream?.close();
    app?.close();
    upstream = http.createServer(startUpstream(handler));
    upstreamPort = await listen(upstream);
    const e = express();
    e.use('/redirect', createSafeRedirectProxy({ filter, logger: { warn() {}, error() {} }, ...extraOpts }));
    app = http.createServer(e);
    port = await listen(app);
  }

  after(() => {
    upstream?.close();
    app?.close();
  });

  test('proxies a public target and sends the EXACT path+query upstream', async () => {
    await withUpstream((req, res) => { res.end('OK-BODY'); });
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/image.jpg?x=1`)}`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body, 'OK-BODY');
    assert.strictEqual(lastReq.url, '/image.jpg?x=1'); // not /image.jpg/?url=...
  });

  test('strips cookie / authorization / x-forwarded-* before forwarding', async () => {
    await withUpstream((req, res) => res.end('ok'));
    await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/`)}`, {
      Cookie: '_oauth2_proxy=VICTIM; KEYCLOAK_IDENTITY=VICTIM',
      Authorization: 'Bearer VICTIM-JWT',
      'X-Forwarded-For': '1.2.3.4',
    });
    assert.strictEqual(lastReq.headers.cookie, undefined);
    assert.strictEqual(lastReq.headers.authorization, undefined);
    assert.strictEqual(lastReq.headers['x-forwarded-for'], undefined);
  });

  test('HTML response: nosniff + sandbox CSP, Set-Cookie and upstream CORS stripped', async () => {
    await withUpstream((req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.setHeader('Set-Cookie', 'session=attacker; Path=/');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end('<script>alert(1)</script>');
    });
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/x.html`)}`);
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
    assert.match(String(r.headers['content-security-policy']), /sandbox/);
    assert.strictEqual(r.headers['set-cookie'], undefined);
    assert.strictEqual(r.headers['access-control-allow-origin'], undefined);
  });

  test('PDF response: nosniff but NO sandbox CSP (Chrome renders it)', async () => {
    await withUpstream((req, res) => {
      res.setHeader('Content-Type', 'application/pdf');
      res.end('%PDF-1.4');
    });
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/doc.pdf`)}`);
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(r.headers['content-security-policy'], undefined);
  });

  test('comma-joined Content-Type ("application/pdf, text/html") is still sandboxed', async () => {
    // Browsers use the LAST valid type in the list, so this renders as HTML.
    await withUpstream((req, res) => {
      res.setHeader('Content-Type', 'application/pdf, text/html');
      res.end('<script>alert(1)</script>');
    });
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/evil`)}`);
    assert.match(String(r.headers['content-security-policy']), /sandbox/);
  });

  test('PDF type check is case-insensitive and allows parameters', async () => {
    await withUpstream((req, res) => {
      res.setHeader('Content-Type', 'Application/PDF; charset=binary');
      res.end('%PDF-1.4');
    });
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/doc.pdf`)}`);
    assert.strictEqual(r.headers['content-security-policy'], undefined);
  });

  test('HEAD on a large file is not refused by the size cap', async () => {
    await withUpstream((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': String(200 * 1024 * 1024) });
      res.end();
    });
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/big.pdf`)}`, {}, 'HEAD');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers['content-length'], String(200 * 1024 * 1024));
  });

  test('a chunked body over the cap is cut off', async () => {
    const total = 2 * 1024 * 1024;
    await withUpstream((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); // no Content-Length
      const chunk = Buffer.alloc(64 * 1024);
      let sent = 0;
      const pump = () => {
        while (sent < total) {
          sent += chunk.length;
          if (!res.write(chunk)) return res.once('drain', pump);
        }
        res.end();
      };
      pump();
    }, { maxBytes: 512 * 1024 });
    const received = await new Promise((resolve) => {
      let n = 0;
      const req = http.get({ host: '127.0.0.1', port, path: `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/stream`)}` }, (res) => {
        res.on('data', (c) => (n += c.length));
        res.on('end', () => resolve(n));
        res.on('aborted', () => resolve(n));
        res.on('error', () => resolve(n));
      });
      req.on('error', () => resolve(n));
    });
    assert.ok(received <= 512 * 1024, `received ${received} bytes, cap is ${512 * 1024}`);
  });

  test('a silent upstream gets a 504 response, not a reset connection', async () => {
    await withUpstream(() => {}, { timeoutMs: 300 }); // never answers
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/slow`)}`);
    assert.strictEqual(r.status, 504);
  });

  test('an upstream reset mid-body does not take the service down', async () => {
    await withUpstream((req, res) => {
      if (req.url === '/reset') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': '100000' });
        res.write(Buffer.alloc(1000));
        setTimeout(() => req.socket.destroy(), 20);
      } else {
        res.end('still-up');
      }
    });
    await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/reset`)}`).catch(() => {});
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/ok`)}`);
    assert.strictEqual(r.body, 'still-up');
  });

  test('refuses an over-large declared body (502)', async () => {
    await withUpstream((req, res) => {
      res.setHeader('Content-Length', String(100 * 1024 * 1024));
      res.end('x');
    });
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/big`)}`);
    assert.strictEqual(r.status, 502);
  });

  test('relays an upstream redirect without following it', async () => {
    let hits = 0;
    await withUpstream((req, res) => {
      hits += 1;
      res.writeHead(302, { Location: 'http://169.254.169.254/' });
      res.end();
    });
    const r = await get(port, `/redirect/?url=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}/r`)}`);
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.headers.location, 'http://169.254.169.254/');
    assert.strictEqual(hits, 1); // not followed server-side
  });
});

// --- guard against the two copies drifting ---------------------------------

describe('safeProxy copies stay in sync', () => {
  test('api/safeProxy.js and mediaserver/safeProxy.js are byte-identical', () => {
    const repoRoot = path.join(__dirname, '..', '..');
    const a = fs.readFileSync(path.join(repoRoot, 'api', 'safeProxy.js'));
    const b = fs.readFileSync(path.join(repoRoot, 'mediaserver', 'safeProxy.js'));
    assert.ok(a.equals(b), 'api/safeProxy.js and mediaserver/safeProxy.js have drifted — keep them identical');
  });
});
