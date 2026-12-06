// Hardened `/redirect` proxy. See #44.
//
// The old handler forwarded to whatever the caller put in `?url=` or the
// `X-Target-URL` header, with no checks: an SSRF that let anyone make the
// server fetch internal-only services (keycloak:8080, metabase:3000,
// PostgREST's admin port, the server's LAN, cloud metadata, ...). Because the
// endpoint is served from the app's own origin, it also forwarded visitors'
// session cookies to third-party hosts and served third-party HTML (and
// Set-Cookie) back as if it were ours.
//
// The one legitimate use stays: loading public external images, PDFs and
// authority records the browser can't fetch directly (CORS / mixed content).
//
// How it is made safe:
//   - http/https schemes and GET/HEAD methods only;
//   - the address is checked WHEN THE CONNECTION IS OPENED, by
//     request-filtering-agent, on the exact IP being dialled (both literal
//     IPs and the connect-time DNS result). Any non-public address — private,
//     loopback, link-local incl. 169.254.169.254, CGNAT, ULA, multicast,
//     reserved — is refused. Checking at connect time (not before) also closes
//     DNS rebinding, since nothing is re-resolved afterwards;
//   - the request is sent to the exact target URL (no path/query smuggling);
//   - cookies / auth / forwarding headers are stripped before forwarding;
//   - the response is handled by us: only an allow-list of headers is relayed
//     (no Set-Cookie, no upstream CORS/HSTS), nosniff is always set, and every
//     response except a plain PDF is sandboxed by CSP, so HTML/SVG/XML can't
//     run script on our origin (Chrome won't render a PDF under a sandbox);
//   - upstream redirects are relayed, never followed server-side;
//   - an upstream idle timeout (504) and a response-size cap.
//
// External *websites* (e.g. papyri.info) can't be shown through any proxy
// (bot challenges, root-relative assets) — that is #47, framed directly.
//
// **Keep this file byte-identical to mediaserver/safeProxy.js** — a test
// (safeProxy.test.js) enforces it.

'use strict';

const { pipeline, Transform } = require('node:stream');
const { createProxyMiddleware } = require('http-proxy-middleware');
const {
  RequestFilteringHttpAgent,
  RequestFilteringHttpsAgent,
} = require('request-filtering-agent');

const DEFAULTS = {
  allowedSchemes: ['http:', 'https:'],
  allowedMethods: ['GET', 'HEAD'],
  timeoutMs: 10_000,
  maxBytes: 25 * 1024 * 1024, // 25 MB — generous for an image / PDF / authority record
  filter: {}, // request-filtering-agent options; tests override to allow loopback
};

// Request headers that must never reach the third-party target. The endpoint
// is on our own origin, so the browser attaches session cookies etc. to every
// proxied request; forwarding them would leak the visitor's session.
const STRIPPED_REQUEST_HEADERS = [
  'cookie',
  'authorization',
  'proxy-authorization',
  'x-target-url',
  'forwarded',
  'x-real-ip',
  // plus every `x-forwarded-*` header (handled by prefix below)
];

// The only response headers relayed back to the browser. Everything else
// (Set-Cookie, upstream Access-Control-*, HSTS, Clear-Site-Data, Alt-Svc,
// upstream CSP, ...) is dropped.
const RESPONSE_HEADER_ALLOWLIST = [
  'content-type',
  'content-length',
  'content-encoding',
  'content-language',
  'content-disposition',
  'content-range',
  'accept-ranges',
  'cache-control',
  'expires',
  'last-modified',
  'etag',
  'location', // relayed, not followed
  'x-frame-options', // respect the origin's own framing policy
  'date',
];

/** Error carrying an HTTP status, so the middleware can map it to a response. */
class TargetError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Parse + scheme-check the raw target; throws TargetError on anything bad. */
function validateTargetUrl(raw, opts = {}) {
  const allowedSchemes = opts.allowedSchemes || DEFAULTS.allowedSchemes;
  if (!raw || typeof raw !== 'string') {
    throw new TargetError(400, 'Missing target URL (?url= or X-Target-URL).');
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new TargetError(400, 'Target URL is not a valid absolute URL.');
  }
  if (!allowedSchemes.includes(url.protocol)) {
    throw new TargetError(400, `Scheme ${url.protocol} is not allowed; use http or https.`);
  }
  return url;
}

function getRawTarget(req) {
  return req.query.url || req.get('X-Target-URL');
}

// True only for a single, plain PDF type. Browsers parse a comma-separated
// Content-Type and use the LAST valid type, so "application/pdf, text/html"
// renders as HTML: any comma (or anything that isn't exactly application/pdf
// plus parameters) must be treated as active content and sandboxed.
function isPlainPdf(contentType) {
  const ct = String(contentType || '').trim().toLowerCase();
  return !ct.includes(',') && /^application\/pdf\s*(;|$)/.test(ct);
}

/**
 * Build the hardened `/redirect` middleware. Options (all optional) mirror
 * DEFAULTS; `filter` is passed to request-filtering-agent (tests use it to
 * allow loopback for the happy-path case).
 */
function createSafeRedirectProxy(options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const logger = opts.logger || console;

  // SSRF enforcement lives here: the agent refuses any non-public address at
  // connect time. One agent per scheme (http-proxy takes a single agent, and
  // an http agent can't service an https request).
  const httpAgent = new RequestFilteringHttpAgent({ keepAlive: false, ...opts.filter });
  const httpsAgent = new RequestFilteringHttpsAgent({ keepAlive: false, ...opts.filter });

  const shared = {
    changeOrigin: true,
    xfwd: false,
    followRedirects: false, // never chase an upstream 3xx into an internal host
    selfHandleResponse: true, // we write the response ourselves (see proxyRes)
    // Upstream idle timeout only. Don't set http-proxy's `timeout`: that is the
    // timeout on the *incoming* client socket, which Node destroys without a
    // response (and which would linger on a kept-alive connection from NPM).
    proxyTimeout: opts.timeoutMs,
    router: (req) => req._safeTarget.origin,
    pathRewrite: (_path, req) => req._safeTarget.pathname + req._safeTarget.search,
    on: {
      proxyReq: (proxyReq, req) => {
        for (const name of proxyReq.getHeaderNames()) {
          if (STRIPPED_REQUEST_HEADERS.includes(name) || name.startsWith('x-forwarded-')) {
            proxyReq.removeHeader(name);
          }
        }
        // http-proxy aborts on proxyTimeout and reports a generic "socket hang
        // up"; flag it so the error handler can answer 504.
        proxyReq.on('timeout', () => {
          req._proxyTimedOut = true;
        });
      },
      proxyRes: (proxyRes, req, res) => {
        // Reject an over-large declared body up front (HEAD has no body).
        const declared = Number(proxyRes.headers['content-length']);
        if (req.method !== 'HEAD' && Number.isFinite(declared) && declared > opts.maxBytes) {
          proxyRes.destroy();
          if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'text/plain' });
            res.end('Upstream response too large.');
          }
          return;
        }

        // Relay only allow-listed headers.
        const headers = {};
        for (const name of RESPONSE_HEADER_ALLOWLIST) {
          if (proxyRes.headers[name] !== undefined) headers[name] = proxyRes.headers[name];
        }
        // Merge any upstream Vary into what cors() already set on res.
        const vary = [res.getHeader('vary'), proxyRes.headers['vary']]
          .filter(Boolean)
          .join(', ');
        if (vary) headers['vary'] = vary;

        // Never sniff; sandbox everything except a plain PDF (Chrome won't
        // render a PDF under a sandbox CSP). See isPlainPdf for the comma trap.
        headers['x-content-type-options'] = 'nosniff';
        if (!isPlainPdf(proxyRes.headers['content-type'])) {
          headers['content-security-policy'] =
            'sandbox allow-popups allow-popups-to-escape-sandbox';
        }

        res.writeHead(proxyRes.statusCode || 502, headers);

        // Stream the body with the size cap enforced on the bytes actually
        // received (chunked / lying content-length). pipeline(), not pipe():
        // if the upstream dies mid-body, the cap trips, or the client goes
        // away, every stream is torn down — a plain pipe() would leave the
        // client hanging on a half-sent response.
        let received = 0;
        const sizeCap = new Transform({
          transform(chunk, _enc, cb) {
            received += chunk.length;
            if (received > opts.maxBytes) return cb(new Error('Upstream response exceeded the size cap.'));
            cb(null, chunk);
          },
        });
        pipeline(proxyRes, sizeCap, res, (err) => {
          if (err) {
            logger.warn?.(`[safe-redirect] ${req.method} ${req._safeTarget?.href}: ${err.message}`);
            res.destroy();
          }
        });
      },
      error: (err, req, res) => {
        const msg = String(err && err.message);
        // Log the parsed href, not the raw query value (no CR/LF log forging).
        logger.warn?.(`[safe-redirect] ${req?.method} ${req?._safeTarget?.href}: ${msg}`);
        if (!res || res.headersSent) {
          res?.destroy?.();
          return;
        }
        // request-filtering-agent refuses with "... is not allowed ..." (no
        // error code; the 403 tests catch it if the wording ever changes).
        let status = 502;
        if (/is not allowed/i.test(msg)) status = 403;
        else if (req?._proxyTimedOut || err?.code === 'ETIMEDOUT') status = 504;
        const body =
          status === 403 ? 'Target address not allowed.'
          : status === 504 ? 'Upstream timed out.'
          : 'Proxy error.';
        res.status(status).json({ error: body });
      },
    },
  };

  const httpProxy = createProxyMiddleware({ ...shared, agent: httpAgent });
  const httpsProxy = createProxyMiddleware({ ...shared, agent: httpsAgent });

  return function safeRedirect(req, res, next) {
    if (!opts.allowedMethods.includes(req.method)) {
      res.setHeader('Allow', opts.allowedMethods.join(', '));
      return res.status(405).json({ error: `Method ${req.method} not allowed.` });
    }
    let url;
    try {
      url = validateTargetUrl(getRawTarget(req), opts);
    } catch (err) {
      if (err instanceof TargetError) return res.status(err.status).json({ error: err.message });
      logger.error?.(`[safe-redirect] unexpected: ${err.stack || err}`);
      return res.status(500).json({ error: 'Internal error validating target.' });
    }
    req._safeTarget = url;
    return (url.protocol === 'https:' ? httpsProxy : httpProxy)(req, res, next);
  };
}

module.exports = {
  createSafeRedirectProxy,
  validateTargetUrl,
  TargetError,
  STRIPPED_REQUEST_HEADERS,
  RESPONSE_HEADER_ALLOWLIST,
};
