/**
 * Dev-only: records which PostgREST views and operators the app actually
 * exercises, by parsing every `makeRequest` query string with the offline
 * engine as it goes by. Click through the app's pages with this on, then in
 * the browser console run `__offlineRecorder.print()` (or read
 * `__offlineRecorder.summary()` directly) — shows views never added to
 * `manifest.js`'s `OFFLINE_VIEWS`, and any query syntax `postgrest.js`
 * doesn't support yet, both as an `unsupported` entry rather than crashing,
 * since this is diagnostic only and must never affect a real (online)
 * request.
 *
 * Wired into `services/query.jsx` behind `import.meta.env.DEV`; a no-op
 * import in production builds (tree-shaken, since nothing calls `record`
 * there).
 */
import { parseQuery, OfflineUnsupportedError } from './postgrest';

const seen = new Map(); // view -> { operators: Set<string>, unsupported: string[] }

function entryFor(view) {
  let e = seen.get(view);
  if (!e) { e = { operators: new Set(), unsupported: [] }; seen.set(view, e); }
  return e;
}

/** Call with every query string `makeRequest`/`makeRequestRaw` sees. Never throws. */
export function recordQuery(queryString) {
  try {
    const parsed = parseQuery(queryString);
    const e = entryFor(parsed.table);
    for (const f of parsed.filters) {
      if (f.type === 'or') f.terms.forEach((t) => e.operators.add(t.op));
      else e.operators.add(f.op);
    }
  } catch (err) {
    const view = queryString.split('?')[0];
    const e = entryFor(view);
    const message = err instanceof OfflineUnsupportedError ? err.message : String(err);
    if (!e.unsupported.includes(message)) e.unsupported.push(message);
  }
}

/** Plain-object snapshot for logging/inspection. */
export function getRecorderSummary() {
  const out = {};
  for (const [view, { operators, unsupported }] of seen) {
    out[view] = { operators: [...operators].sort(), unsupported };
  }
  return out;
}

export function clearRecorderSummary() {
  seen.clear();
}

export function printRecorderSummary() {
  // eslint-disable-next-line no-console
  console.table(getRecorderSummary());
}

// Console access for a manual click-through session — see the file header.
// `typeof window` guard: this module also loads under vitest (happy-dom
// provides `window`, so tests exercise this too) and in any non-browser
// import; `import.meta.env.DEV` guard: never in a production bundle.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  window.__offlineRecorder = { summary: getRecorderSummary, print: printRecorderSummary, clear: clearRecorderSummary };
}
