// Shared PostgREST query-building helpers for translating a MUI
// DataGrid filter model into a query string. Used by
// components/layout/Table.jsx (PaginatedViewTable's server-side fetch).

// PostgREST treats commas / parens as separators inside `or=(...)`
// and `in.(...)` value lists. Escape values that contain them by
// wrapping in double quotes (and escaping embedded quotes).
const pgrstQuoteIfNeeded = (v) => {
  const s = String(v);
  if (/[(),"]/.test(s)) return '"' + s.replace(/"/g, '\\"') + '"';
  return s;
};

// Translate a single MUI DataGrid filter item into a PostgREST
// query-string fragment (without the leading '?' or '&').
// `colType` is the DataGrid column `type` (e.g. 'date' / 'dateTime')
// so we can format Date values correctly.
// Returns null if the item is incomplete or unsupported.
export const filterItemToPostgrest = (item, colType) => {
  if (!item || !item.field) return null;
  const { field, operator, value } = item;
  const needsValue = !['isEmpty', 'isNotEmpty'].includes(operator);
  if (needsValue && (value === undefined || value === '' || value === null)) return null;
  // MUI's date / dateTime filter inputs hand us JS Date objects. Left
  // as-is these stringify to 'Tue Feb 10 2026 01:00:00 GMT+0100 (…)',
  // which PostgREST rejects with a 400. Normalise to ISO: a `date`
  // column wants a bare 'YYYY-MM-DD', a `dateTime` (timestamp) column
  // wants a full ISO instant.
  const fmt = (v) => {
    if (v instanceof Date) {
      if (Number.isNaN(v.getTime())) return '';
      return colType === 'dateTime' ? v.toISOString() : v.toISOString().slice(0, 10);
    }
    return v;
  };
  if (needsValue && !Array.isArray(value) && fmt(value) === '') return null;
  const enc = (v) => encodeURIComponent(pgrstQuoteIfNeeded(fmt(v)));
  switch (operator) {
    case 'contains':    return `${field}=ilike.*${enc(value)}*`;
    case 'equals':
    case '=':
    case 'is':          return `${field}=eq.${enc(value)}`;
    case '!=':
    case 'not':         return `${field}=neq.${enc(value)}`;
    case 'startsWith':  return `${field}=ilike.${enc(value)}*`;
    case 'endsWith':    return `${field}=ilike.*${enc(value)}`;
    case '>':
    case 'after':       return `${field}=gt.${enc(value)}`;
    case '>=':
    case 'onOrAfter':   return `${field}=gte.${enc(value)}`;
    case '<':
    case 'before':      return `${field}=lt.${enc(value)}`;
    case '<=':
    case 'onOrBefore':  return `${field}=lte.${enc(value)}`;
    case 'isEmpty':     return `${field}=is.null`;
    case 'isNotEmpty':  return `${field}=not.is.null`;
    case 'isAnyOf':
      if (!Array.isArray(value) || value.length === 0) return null;
      return `${field}=in.(${value.map(enc).join(',')})`;
    default:            return null;
  }
};

// Build a PostgREST `or=(...)` clause that matches the given quick-
// filter words against every searchable string column. Each word is
// AND-ed (a row must match every word in at least one column); within
// a word we OR across columns. Returns null if there's nothing to
// search.
export const quickFilterToPostgrest = (words, fields) => {
  if (!words || !words.length || !fields || !fields.length) return null;
  return words
    .filter((w) => w !== undefined && w !== null && String(w).length > 0)
    .map((w) => {
      const enc = encodeURIComponent(pgrstQuoteIfNeeded(`*${w}*`));
      const parts = fields.map((f) => `${f}.ilike.${enc}`);
      return `or=(${parts.join(',')})`;
    })
    .join('&');
};

// Translate a DataGrid filterModel (column filters + quick filter) into
// an array of PostgREST query-string fragments (no leading '?'/'&').
export function buildFilterClauses({ filterModel, columns, qfFields }) {
  const colTypeByField = {};
  (columns || []).forEach((c) => { if (c && c.field) colTypeByField[c.field] = c.type; });
  const clauses = (filterModel?.items || [])
    .map((it) => filterItemToPostgrest(it, colTypeByField[it.field]))
    .filter(Boolean);
  const quickClause = quickFilterToPostgrest(filterModel?.quickFilterValues, qfFields);
  return quickClause ? [...clauses, quickClause] : clauses;
}
