/**
 * Offline fallback for `services/query.jsx`: runs a PostgREST query string
 * against the on-device row store instead of the network, once connectivity
 * (`offline/connectivity.js`) says there's no route to the server.
 *
 * Pagination note: the app's `makeRequestRaw` call sites (`Table.jsx`,
 * `useRecordNav.js`) paginate via the `Range`/`Range-Unit` request headers
 * (PostgREST's header-based pagination), not `limit=`/`offset=` query
 * params — `offline/postgrest.js`'s own `limit`/`offset` support is for a
 * different caller (`snapshot.js`'s bulk fetch, which only ever runs online).
 * So the `Range` header is handled here, on top of `applyQuery`'s result,
 * with a synthetic `Content-Range` response header matching what PostgREST
 * would send, since that's the only part of the response these call sites
 * actually read.
 */
import { parseQuery, applyQuery } from './postgrest';
import { OFFLINE_VIEWS_BY_NAME } from './manifest';
import { LOOKUP_VIEW, derivedLookupRows, itemsWithPending } from './apothiki';

export class OfflineReadOnlyError extends Error {
  constructor(message = 'Can\u2019t make changes while offline.') {
    super(message);
    this.name = 'OfflineReadOnlyError';
  }
}

/** A view the offline manifest doesn't mirror (e.g. `list_photo_*`, `edit_*`). */
export class OfflineViewNotCachedError extends Error {
  constructor(view) {
    super(`"${view}" isn't available offline.`);
    this.name = 'OfflineViewNotCachedError';
  }
}

function parseRangeHeader(headers) {
  const raw = headers?.Range ?? headers?.range;
  if (!raw) return null;
  const m = /^(\d+)-(\d+)$/.exec(String(raw));
  if (!m) return null;
  return { from: Number(m[1]), to: Number(m[2]) };
}

/**
 * @param {string} method
 * @param {string} queryString scoped query, e.g. `"list_bags?order=identifier"`
 * @param {object} headers original request headers (for `Range`)
 * @param {import('./rowStore').RowStore} rowStore
 * @returns {Promise<{data: object[], headers: {'content-range': string}}>}
 */
export async function runOfflineRequest(method, queryString, headers, rowStore) {
  if (String(method).toLowerCase() !== 'get') throw new OfflineReadOnlyError();

  const parsed = parseQuery(queryString);
  // Answered from other views, not mirrored (offline/apothiki.js).
  const derived = parsed.table === LOOKUP_VIEW;
  const entry = derived ? { view: LOOKUP_VIEW, pk: 'uuid' } : OFFLINE_VIEWS_BY_NAME[parsed.table];
  if (!entry) throw new OfflineViewNotCachedError(parsed.table);

  // A record page's `<edit_view>?uuid=eq.<id>`: one indexed row instead of parsing the whole view.
  const [only] = parsed.filters;
  const isPkLookup = parsed.filters.length === 1 && only.type === 'cmp' && only.op === 'eq'
    && !only.negate && only.column === entry.pk && typeof rowStore.getRowByPk === 'function';
  let sourceRows;
  if (derived) {
    sourceRows = await derivedLookupRows(rowStore, isPkLookup ? only.value : null);
  } else {
    sourceRows = isPkLookup
      ? [await rowStore.getRowByPk(parsed.table, only.value)].filter(Boolean)
      : await rowStore.getRows(parsed.table);
  }
  // Queued check-ins move bags and finds before they reach the server. Laid
  // over the rows ahead of the filters, so `crate=eq.<x>` already sees them.
  if (parsed.table === 'list_apothiki_items') sourceRows = await itemsWithPending(rowStore, sourceRows);
  const { rows, total } = applyQuery(sourceRows, parsed);

  const range = parseRangeHeader(headers);
  if (!range) {
    const last = Math.max(rows.length - 1, 0);
    return { data: rows, headers: { 'content-range': `0-${last}/${total}` } };
  }

  const page = rows.slice(range.from, range.to + 1);
  const lastIndex = Math.min(range.to, total - 1);
  const contentRange = page.length ? `${range.from}-${lastIndex}/${total}` : `*/${total}`;
  return { data: page, headers: { 'content-range': contentRange } };
}
