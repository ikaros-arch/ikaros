/**
 * A PostgREST query-string engine that runs entirely against in-memory rows.
 *
 * Phase I.1 Step 2: the offline cache stores PostgREST views verbatim; when
 * the app is offline, `services/query.jsx` hands the exact same query string
 * it would have sent over HTTP to this module instead, so no page changes.
 * That only works because the PostgREST surface this app actually uses is
 * small — confirmed by grepping every `makeRequest`/`makeRequestRaw` call
 * site in `app/src` (2026-10-02): operators `eq`, `neq`, `ilike`, `cs`, `in`,
 * `is`/`not.is`, `gt`/`gte`/`lt`/`lte`; params `select` (incl. `alias:col`,
 * never resource embedding — no `select=table(cols)` anywhere in the app),
 * `order` (incl. multi-key and `nullsfirst`/`nullslast`), `limit`, `offset`,
 * and a flat, non-nested `or=(col.op.val,...)`. No `and=`, no full-text
 * search operators, nothing else — so unsupported syntax throws rather than
 * silently doing the wrong thing.
 *
 * SQL three-valued logic matters here: a comparison against a NULL column
 * is never true in Postgres, so `eq`/`neq`/`gt`/`gte`/`lt`/`lte` all treat a
 * null/undefined row value as "no match" rather than falling back to a JS
 * `== null` comparison, which would get `neq` backwards.
 */

export class OfflineUnsupportedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OfflineUnsupportedError';
  }
}

const COMPARISON_OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte']);
const SUPPORTED_OPS = new Set([...COMPARISON_OPS, 'like', 'ilike', 'is', 'in', 'cs']);

/**
 * Split on `sep` at depth 0 only — inside `()`/`{}` and double-quoted
 * sections the separator is left alone. Used for both the top-level
 * `or=(...)` group and for `in.(...)`/`cs.{...}` value lists (which, inside
 * an `or=` term, can themselves contain the group's own comma separator).
 */
export function splitTopLevel(str, sep = ',') {
  const parts = [];
  let depth = 0;
  let inQuotes = false;
  let current = '';
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '"' && str[i - 1] !== '\\') inQuotes = !inQuotes;
    if (!inQuotes) {
      if (ch === '(' || ch === '{') depth += 1;
      else if (ch === ')' || ch === '}') depth -= 1;
    }
    if (ch === sep && depth === 0 && !inQuotes) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/** Strip one layer of matching double quotes from a list element, if present. */
function unquote(s) {
  const t = s.trim();
  if (t.length >= 2 && t[0] === '"' && t[t.length - 1] === '"') return t.slice(1, -1);
  return t;
}

/** Parse a `(a,b,c)` or `{a,b,c}` value list into plain strings. */
function parseValueList(raw, open, close) {
  const trimmed = raw.trim();
  if (trimmed[0] !== open || trimmed[trimmed.length - 1] !== close) {
    throw new OfflineUnsupportedError(`Expected a "${open}...${close}" list, got "${raw}"`);
  }
  const inner = trimmed.slice(1, -1);
  if (inner === '') return [];
  return splitTopLevel(inner, ',').map(unquote);
}

/**
 * Convert a PostgREST `like`/`ilike` pattern (`*` = SQL `%`, `_` = SQL `_`)
 * to a RegExp. `s` flag so `.` also matches newlines, matching SQL LIKE.
 */
export function likePatternToRegExp(pattern, caseInsensitive) {
  let out = '';
  for (const ch of pattern) {
    if (ch === '*') out += '.*';
    else if (ch === '_') out += '.';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, caseInsensitive ? 'is' : 's');
}

/**
 * Compare two values for ordering/range operators. Best-effort type
 * coercion since the client only has JSON values, not column types: numeric
 * if both sides parse as finite numbers, else timestamp if both parse as
 * dates, else plain string comparison. Returns null (never a verdict) if
 * either side is null/undefined — the SQL "comparisons with NULL are
 * unknown" rule.
 * @returns {-1|0|1|null}
 */
export function compareValues(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  const na = typeof a === 'number' ? a : (typeof a === 'string' && a.trim() !== '' && Number.isFinite(Number(a)) ? Number(a) : null);
  const nb = typeof b === 'number' ? b : (typeof b === 'string' && b.trim() !== '' && Number.isFinite(Number(b)) ? Number(b) : null);
  if (na !== null && nb !== null) return na < nb ? -1 : na > nb ? 1 : 0;
  const da = typeof a === 'string' ? Date.parse(a) : NaN;
  const db = typeof b === 'string' ? Date.parse(b) : NaN;
  if (!Number.isNaN(da) && !Number.isNaN(db)) return da < db ? -1 : da > db ? 1 : 0;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function valuesEqual(rowValue, filterValue) {
  const cmp = compareValues(rowValue, filterValue);
  return cmp === 0;
}

/**
 * Parse `op.value` (the part of a filter after an optional `not.` prefix)
 * into a typed, pre-processed value ready for `evaluateCmp`.
 */
function parseOperatorValue(op, raw) {
  switch (op) {
    case 'in':
      return parseValueList(raw, '(', ')');
    case 'cs':
      return parseValueList(raw, '{', '}');
    case 'is':
      if (raw !== 'null' && raw !== 'true' && raw !== 'false') {
        throw new OfflineUnsupportedError(`Unsupported "is.${raw}" (only null/true/false)`);
      }
      return raw;
    case 'like':
    case 'ilike':
      return likePatternToRegExp(raw, op === 'ilike');
    default:
      return raw; // eq/neq/gt/gte/lt/lte: compared lazily, keep as the raw string
  }
}

/**
 * @param {string} column
 * @param {string} token e.g. `"eq.5"`, `"not.is.null"`, `"in.(a,b)"`
 * @returns {{type:'cmp', column:string, op:string, negate:boolean, value:*}}
 */
export function parseFilterTerm(column, token) {
  let negate = false;
  let rest = token;
  if (rest.startsWith('not.')) {
    negate = true;
    rest = rest.slice(4);
  }
  const dot = rest.indexOf('.');
  if (dot === -1) throw new OfflineUnsupportedError(`Unrecognised filter "${column}=${token}"`);
  const op = rest.slice(0, dot);
  const raw = rest.slice(dot + 1);
  if (!SUPPORTED_OPS.has(op)) throw new OfflineUnsupportedError(`Unsupported operator "${op}" in "${column}=${token}"`);
  return { type: 'cmp', column, op, negate, value: parseOperatorValue(op, raw) };
}

/** Parse one `column.op.value` term from inside an `or=(...)` group. */
function parseOrTerm(term) {
  const dot = term.indexOf('.');
  if (dot === -1) throw new OfflineUnsupportedError(`Unrecognised or-term "${term}"`);
  return parseFilterTerm(term.slice(0, dot), term.slice(dot + 1));
}

/** Parse `select=col,alias:col2,...` into `[{ column, alias }]`, or null for `select *`. */
function parseSelect(raw) {
  if (raw == null) return null;
  return splitTopLevel(raw, ',').filter(Boolean).map((part) => {
    if (part.includes('(')) {
      throw new OfflineUnsupportedError(`Resource embedding is not supported offline: "select=${raw}"`);
    }
    const colonIx = part.indexOf(':');
    return colonIx === -1
      ? { column: part, alias: part }
      : { column: part.slice(colonIx + 1), alias: part.slice(0, colonIx) };
  });
}

const NULLS = new Set(['nullsfirst', 'nullslast']);
const DIRS = new Set(['asc', 'desc']);

/** Parse `order=col.asc,col2.desc.nullsfirst,col3` (default asc, SQL-default nulls placement). */
function parseOrder(raw) {
  if (raw == null) return null;
  return splitTopLevel(raw, ',').filter(Boolean).map((part) => {
    const tokens = part.split('.');
    const column = tokens.shift();
    let desc = false;
    let nulls = null;
    for (const t of tokens) {
      if (DIRS.has(t)) desc = t === 'desc';
      else if (NULLS.has(t)) nulls = t === 'nullsfirst' ? 'first' : 'last';
      else throw new OfflineUnsupportedError(`Unrecognised order modifier "${t}" in "order=${raw}"`);
    }
    if (nulls === null) nulls = desc ? 'first' : 'last'; // Postgres default
    return { column, desc, nulls };
  });
}

function parseIntParam(raw, name) {
  if (raw == null) return null;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 0) throw new OfflineUnsupportedError(`Invalid "${name}=${raw}"`);
  return n;
}

const KNOWN_PARAMS = new Set(['select', 'order', 'limit', 'offset', 'or']);

/**
 * Parse a PostgREST query string, e.g. `"list_bags?trench=eq.X&order=identifier"`.
 * @param {string} queryString
 */
export function parseQuery(queryString) {
  const qIx = queryString.indexOf('?');
  const table = qIx === -1 ? queryString : queryString.slice(0, qIx);
  const search = qIx === -1 ? '' : queryString.slice(qIx + 1);

  const filters = [];
  let select = null;
  let order = null;
  let limit = null;
  let offset = null;

  if (search) {
    for (const pair of search.split('&')) {
      if (!pair) continue;
      const eqIx = pair.indexOf('=');
      if (eqIx === -1) throw new OfflineUnsupportedError(`Malformed query param "${pair}"`);
      const key = pair.slice(0, eqIx);
      const value = pair.slice(eqIx + 1);
      if (key === 'select') select = parseSelect(value);
      else if (key === 'order') order = parseOrder(value);
      else if (key === 'limit') limit = parseIntParam(value, 'limit');
      else if (key === 'offset') offset = parseIntParam(value, 'offset');
      else if (key === 'or') {
        const trimmed = value.trim();
        if (trimmed[0] !== '(' || trimmed[trimmed.length - 1] !== ')') {
          throw new OfflineUnsupportedError(`Malformed "or=${value}" (expected a parenthesised group)`);
        }
        const terms = splitTopLevel(trimmed.slice(1, -1), ',').filter(Boolean).map(parseOrTerm);
        filters.push({ type: 'or', terms });
      } else if (!KNOWN_PARAMS.has(key)) {
        filters.push(parseFilterTerm(key, value));
      }
    }
  }

  return { table, filters, select, order, limit, offset };
}

function evaluateCmp(row, node) {
  const { column, op, value } = node;
  const rowValue = row[column];
  let result;
  switch (op) {
    case 'eq': result = rowValue != null && valuesEqual(rowValue, value); break;
    case 'neq': result = rowValue != null && !valuesEqual(rowValue, value); break;
    case 'gt': { const c = compareValues(rowValue, value); result = c !== null && c > 0; break; }
    case 'gte': { const c = compareValues(rowValue, value); result = c !== null && c >= 0; break; }
    case 'lt': { const c = compareValues(rowValue, value); result = c !== null && c < 0; break; }
    case 'lte': { const c = compareValues(rowValue, value); result = c !== null && c <= 0; break; }
    case 'like':
    case 'ilike': result = rowValue != null && value.test(String(rowValue)); break;
    case 'is':
      if (value === 'null') result = rowValue === null || rowValue === undefined;
      else if (value === 'true') result = rowValue === true;
      else result = rowValue === false;
      break;
    case 'in': result = rowValue != null && value.some((v) => valuesEqual(rowValue, v)); break;
    case 'cs': {
      const arr = Array.isArray(rowValue) ? rowValue : null;
      result = arr !== null && value.every((fv) => arr.some((rv) => valuesEqual(rv, fv)));
      break;
    }
    default:
      throw new OfflineUnsupportedError(`Unsupported operator "${op}"`); // unreachable, SUPPORTED_OPS already checked
  }
  return node.negate ? !result : result;
}

function evaluateFilter(row, node) {
  if (node.type === 'or') return node.terms.some((t) => evaluateCmp(row, t));
  return evaluateCmp(row, node);
}

function project(row, select) {
  if (!select) return row;
  const out = {};
  for (const { column, alias } of select) out[alias] = row[column];
  return out;
}

/**
 * Run a parsed query against an array of plain-object rows.
 * @returns {{rows: object[], total: number}} `total` is the filtered count
 *   before `limit`/`offset` — the offline equivalent of PostgREST's
 *   `Content-Range` total, for `makeRequestRaw` callers (e.g. record nav).
 */
export function applyQuery(rows, parsed) {
  let result = rows.filter((row) => parsed.filters.every((f) => evaluateFilter(row, f)));

  if (parsed.order) {
    const { order } = parsed;
    result = [...result].sort((a, b) => {
      for (const { column, desc, nulls } of order) {
        const av = a[column];
        const bv = b[column];
        const aNull = av === null || av === undefined;
        const bNull = bv === null || bv === undefined;
        if (aNull && bNull) continue;
        if (aNull) return nulls === 'first' ? -1 : 1;
        if (bNull) return nulls === 'first' ? 1 : -1;
        const cmp = compareValues(av, bv);
        if (cmp !== 0 && cmp !== null) return desc ? -cmp : cmp;
      }
      return 0;
    });
  }

  const total = result.length;

  if (parsed.offset) result = result.slice(parsed.offset);
  if (parsed.limit != null) result = result.slice(0, parsed.limit);

  return { rows: result.map((row) => project(row, parsed.select)), total };
}

/** Parse and run in one step — the function `services/query.jsx` calls directly. */
export function runOfflineQuery(rows, queryString) {
  return applyQuery(rows, parseQuery(queryString));
}
