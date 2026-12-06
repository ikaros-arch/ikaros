import axios from "axios";
import { useStore } from '@/stores/store';
import { applyScopeToQuery, getScope, parseTableName } from 'services/scopeFilter';
// Dev-only diagnostic: see src/offline/devRecorder.js. Tree-shaken out of
// production builds since recordQuery() is only ever called behind DEV.
import { recordQuery } from '@/offline/devRecorder';
import { isNativeApp } from 'helpers/platform';
import { isOffline, reportRequestFailure, reportRequestSuccess, probeServer } from '@/offline/connectivity';
import { getOfflineRowStore, getOutbox } from '@/offline/offlineStore';
import { runOfflineRequest } from '@/offline/offlineFallback';
import { routeWrite } from '@/offline/offlineWrites';
import { replayRequest } from '@/offline/flush';
import { stripPending } from '@/offline/provisional';
import { queryRefersToPending } from '@/offline/pendingIndex';
import { Filesystem } from '@capacitor/filesystem';
import { UPLOAD_VIEW, sendQueuedUpload, removeUploadFile } from '@/offline/uploadQueue';
import { isLookupView, revalidateLookup } from '@/offline/lookupCache';
import { isConnectivityError } from '@/offline/networkError';

/**
 * Serve a request from the on-device cache (Phase I.1 Step 5). Called when
 * offline, as a fallback after a live request just failed, and — since Phase
 * I.3 step 7 — for the lookup views even while online. Only ever reached on
 * the native app; `isNativeApp()` gates every call site below.
 */
async function offlineFallback(method, scopedTable, headers) {
  const rowStore = await getOfflineRowStore();
  return runOfflineRequest(method, scopedTable, headers, rowStore);
}

/**
 * Refresh a lookup into the mirror behind the read that was just answered
 * from it. Detached on purpose — the caller already has its rows and must not
 * wait — so nothing here may reject: see `revalidateLookup`.
 *
 * The request it is given skips both the cache (`X-Live-Only`, or it would
 * re-answer itself from the very rows it is refreshing) and the scope filter
 * (`X-Skip-Scope`, since the mirror holds every row unscoped and a scoped
 * refetch would replace a complete view with a filtered one).
 */
function revalidateLookupInBackground(scopedTable) {
  const view = parseTableName(scopedTable);
  revalidateLookup({
    view,
    // `data` matters here: the freshness/watermark probes are RPC POSTs.
    request: (method, table, data = {}) => makeRequest(method, table, data, {
      [LIVE_ONLY_HEADER]: '1', 'X-Skip-Scope': '1',
    }),
    getRowStore: getOfflineRowStore,
    // eslint-disable-next-line no-console -- a detached refresh has nobody to report to
    onError: (error) => console.warn(`lookup refresh failed for ${view}:`, error?.message ?? error),
  });
}

/**
 * `X-Live-Only: 1` — never answer this request from the offline cache (the
 * snapshot sync itself: a failed fetch must throw, not silently return stale
 * or empty cached rows). Consumed here, never sent to the server.
 */
export const LIVE_ONLY_HEADER = 'X-Live-Only';

function takeLiveOnly(headers) {
  const liveOnly = Boolean(headers[LIVE_ONLY_HEADER]);
  delete headers[LIVE_ONLY_HEADER];
  return liveOnly;
}

/**
 * `X-No-Lookup-Cache: 1` — skip only the online lookup cache, nothing else
 * (Phase I.2). What `{ live: true }` in `hooks/getData.js` means: re-read the
 * pickers right after creating a record, from the server when online, so the
 * new record is in them. Unlike `X-Live-Only`, offline it still falls back to
 * the mirror — which, for a record created offline, is the only place it is.
 * Consumed here, never sent to the server.
 */
export const NO_LOOKUP_CACHE_HEADER = 'X-No-Lookup-Cache';

function takeNoLookupCache(headers) {
  const skip = Boolean(headers[NO_LOOKUP_CACHE_HEADER]);
  delete headers[NO_LOOKUP_CACHE_HEADER];
  return skip;
}

/**
 * Give a write to the outbox when it belongs there (Phase I.2, see
 * `offline/offlineWrites.js`): a create while offline, or an edit or delete
 * of a record that has not synced yet. Returns the response data, or null to
 * carry on as before.
 */
async function localWrite(method, table, body, offline) {
  return routeWrite(method, table, body, {
    offline,
    rowStore: await getOfflineRowStore(),
    outbox: await getOutbox(),
    removeUploadFile: (payload) => removeUploadFile(payload, { fs: Filesystem }),
  });
}

/**
 * `X-Skip-Scope: 1` — opt-out header for call sites that must read
 * data unfiltered (e.g. the Settings page's own scope picker, which
 * needs the full project/area/trench list regardless of the active
 * scope). The header is consumed here and never sent to the server.
 */
export async function makeRequest(method, table, data = {}, headers = {}) {
  const apiEndpoint = useStore.getState().env.apiEndpoint;

  // Historically several call sites passed `headers` as a raw header
  // string (e.g. `"Prefer: return=representation"`) instead of an
  // object. Before the scope-filter refactor that string was forwarded
  // directly to axios; after the refactor it would be spread into an
  // object of single-character keys, silently dropping the header.
  // Call sites have been migrated to object form, but we keep this
  // normalisation as a safety net so the regression can't recur.
  let normalisedHeaders;
  if (typeof headers === 'string') {
    normalisedHeaders = {};
    headers.split(/\r?\n/).forEach((line) => {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const key = line.slice(0, idx).trim();
        const value = line.slice(idx + 1).trim();
        if (key) normalisedHeaders[key] = value;
      }
    });
  } else {
    normalisedHeaders = { ...(headers || {}) };
  }

  let scopedTable = table;
  const skipScope = normalisedHeaders['X-Skip-Scope'] || normalisedHeaders['x-skip-scope'];
  delete normalisedHeaders['X-Skip-Scope'];
  delete normalisedHeaders['x-skip-scope'];

  if (!skipScope && String(method).toLowerCase() === 'get') {
    scopedTable = applyScopeToQuery(table, getScope());
  }

  if (import.meta.env.DEV && String(method).toLowerCase() === 'get') recordQuery(scopedTable);

  const liveOnly = takeLiveOnly(normalisedHeaders);
  const skipLookupCache = takeNoLookupCache(normalisedHeaders);
  const native = isNativeApp() && !liveOnly;
  const isGet = String(method).toLowerCase() === 'get';
  // A record page saves back the whole row it loaded; for a record created
  // offline that row carries `_pending`, which is not a column (PGRST204).
  const body = isGet ? data : stripPending(data);

  if (native && !isGet) {
    const handled = await localWrite(method, scopedTable, body, isOffline());
    if (handled) return handled;
  }

  if (native && isOffline()) {
    const result = await offlineFallback(method, scopedTable, normalisedHeaders);
    return result.data;
  }

  // A read about a record that exists only on this device — still queued, or
  // refused by the server — can only be answered here, online too (Phase I.2;
  // see offline/pendingIndex.js).
  if (native && isGet && queryRefersToPending(scopedTable)) {
    const result = await offlineFallback(method, scopedTable, normalisedHeaders);
    return result.data;
  }

  // Phase I.3 step 7: answer the near-static lookups from the mirror even
  // when online, then refresh them behind the read. Saves a round trip per
  // lookup on every app start — see `offline/lookupCache.js` for which views
  // qualify, why the scope-picker sources do not, and why this is
  // stale-while-revalidate rather than cache-first.
  if (native && isGet && !skipLookupCache && isLookupView(scopedTable)) {
    try {
      const result = await offlineFallback(method, scopedTable, normalisedHeaders);
      revalidateLookupInBackground(scopedTable);
      return result.data;
    } catch {
      // Nothing mirrored yet (no sync on this device, or the view was added
      // in an app update): fall through to the network, as if this branch
      // did not exist.
    }
  }

  const url = apiEndpoint + scopedTable;

  try {
    const response = await axios({
      method: method,
      url: url,
      data: body,
      headers: normalisedHeaders
    });

    if (native) reportRequestSuccess();
    // console.log(response.status + " " + response.statusText + ": " + url);
    // Process your response here
    return response.data;
  } catch (error) {
    // A create that could not reach the server is queued instead. Safe even
    // if it did arrive and only the reply was lost: replay is idempotent.
    if (native && !isGet && isConnectivityError(error)) {
      reportRequestFailure();
      const handled = await localWrite(method, scopedTable, body, true);
      if (handled) return handled;
    }
    if (native && isGet && isConnectivityError(error)) {
      reportRequestFailure();
      try {
        const result = await offlineFallback(method, scopedTable, normalisedHeaders);
        return result.data;
      } catch {
        // Neither cached (e.g. a view outside the offline manifest) — fall
        // through to the original network error, more informative than this one.
      }
    }
    console.error('Failed to fetch data:', error);
    throw error;
    // Handle error here
  }
}

/**
 * Rows for the duplicate-number check (Phase I.2, WP5; `offline/duplicates.js`).
 * On the device, from the mirror — online or not — because it holds the
 * records still waiting in the outbox, which the server has not seen; the
 * mirror is at most one poll (~30 s) behind otherwise. Falls back to the
 * server if nothing is mirrored yet; in the browser it always asks the
 * server. Unscoped either way: a duplicate outside the Data Scope is still one.
 */
export async function readForDuplicateCheck(query) {
  if (isNativeApp()) {
    try {
      return (await offlineFallback('get', query, {})).data;
    } catch {
      // no mirror yet
    }
  }
  return makeRequest('get', query, {}, { 'X-Skip-Scope': '1' });
}

/**
 * Send one outbox item to the server (Phase I.2) — the `send` that
 * `offline/flush.js` is given. `X-Live-Only` matters twice over: it keeps the
 * request away from the mirror *and* from `localWrite`, which would otherwise
 * put an offline-looking POST straight back in the outbox.
 */
export function replayOutboxItem(item) {
  // A photo's file (WP8): the storage API's multipart upload, as
  // FileUpload.jsx makes it online, then the device copy is removed.
  if (item.view === UPLOAD_VIEW) {
    return sendQueuedUpload(item, {
      fs: Filesystem,
      uploadUrl: `https://${useStore.getState().env.domainName}/upload/`,
      post: (url, form) => axios.post(url, form, { headers: { 'Content-Type': 'multipart/form-data' } }),
      // Tells a refusal hidden by CORS (a 413) from a dropped connection.
      isReachable: () => probeServer(`https://${useStore.getState().env.domainName}/upload/health`),
    });
  }
  const { table, body, prefer } = replayRequest(item);
  return makeRequest('POST', table, body, { Prefer: prefer, [LIVE_ONLY_HEADER]: '1' });
}

/**
 * Same as `makeRequest` but returns the full axios response so callers
 * can read response headers (notably `Content-Range`, which PostgREST
 * uses to report the total row count when paginating with the
 * `Range` request header).
 */
export async function makeRequestRaw(method, table, data = {}, headers = {}) {
  const apiEndpoint = useStore.getState().env.apiEndpoint;

  let normalisedHeaders;
  if (typeof headers === 'string') {
    normalisedHeaders = {};
    headers.split(/\r?\n/).forEach((line) => {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const key = line.slice(0, idx).trim();
        const value = line.slice(idx + 1).trim();
        if (key) normalisedHeaders[key] = value;
      }
    });
  } else {
    normalisedHeaders = { ...(headers || {}) };
  }

  let scopedTable = table;
  const skipScope = normalisedHeaders['X-Skip-Scope'] || normalisedHeaders['x-skip-scope'];
  delete normalisedHeaders['X-Skip-Scope'];
  delete normalisedHeaders['x-skip-scope'];

  if (!skipScope && String(method).toLowerCase() === 'get') {
    scopedTable = applyScopeToQuery(table, getScope());
  }

  const liveOnly = takeLiveOnly(normalisedHeaders);
  const native = isNativeApp() && !liveOnly;
  const isGet = String(method).toLowerCase() === 'get';

  if (native && isOffline()) {
    return offlineFallback(method, scopedTable, normalisedHeaders);
  }

  // As in makeRequest: about a record that exists only on this device.
  if (native && isGet && queryRefersToPending(scopedTable)) {
    return offlineFallback(method, scopedTable, normalisedHeaders);
  }

  const url = apiEndpoint + scopedTable;

  try {
    const response = await axios({
      method,
      url,
      data,
      headers: normalisedHeaders,
    });
    if (native) reportRequestSuccess();
    return response;
  } catch (error) {
    if (native && isGet && isConnectivityError(error)) {
      reportRequestFailure();
      try {
        return await offlineFallback(method, scopedTable, normalisedHeaders);
      } catch {
        // fall through to the original network error below
      }
    }
    throw error;
  }
}

export async function externalRequest(method, url, data = {}, headers = {}) {
  
  try {
    const response = await axios({
      method: method,
      url: url,
      data: data,
      headers: headers
    });

    console.log(response.status + " " + response.statusText + ": " + url);
    // Process your response here
    return response.data;
  } catch (error) {
    console.error('Failed to fetch data:', error);
    throw error;
    // Handle error here
  }
}