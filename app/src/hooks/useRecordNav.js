import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { makeRequestRaw } from 'services/query';

// Above this many rows we don't enumerate ids for a cold lookup. Only
// Analysis/Pottery (~108k) exceeds it; every other record page's list is
// comfortably under, including the sub-typed Bag/Analysis routes, which
// are the only ones these arrows appear on. For reference, non-paginated
// drawers already fetch up to ~28k rows with ALL columns on open, so an
// id-only fetch of this size is cheap by comparison.
const MAX_ENUMERABLE_ROWS = 30000;

/**
 * Resolves the previous/next record relative to `currData` within
 * `listTable`'s current order and navigates to it. Deferred entirely to
 * click — renders with zero requests.
 *
 * Row order comes from the list view's own SQL `ORDER BY` (see
 * scripts/schema-migration/keros/057_add_order_by_for_record_nav.sql),
 * or from the user's grid filter/sort once they've applied one.
 *
 * Resolution order (first hit wins):
 *  1. `tableViewOrder[listTable]` — the full ordered id list. Populated
 *     for free by SelectTable whenever the drawer has been opened, and
 *     otherwise fetched once per session on the first arrow click. Note
 *     a filter/sort can ONLY exist if the drawer has been opened, in
 *     which case this is already populated — so the cold fetch never has
 *     to reproduce filter/sort state, only the view's own order.
 *  2. `tableViewPage[listTable]` — the loaded page of a paginated table.
 *     Serves same-page neighbours with no request; at a page edge the
 *     neighbour sits at a known offset in the same result set, so it's
 *     fetched by `Range` using the grid's own query.
 *
 * @param {object} opts
 * @param {string} opts.listTable    Same resource path passed to TableDrawer.
 * @param {string} [opts.idCol]      Row id field. Default 'uuid'.
 * @param {object} opts.currData     The currently loaded record.
 * @param {boolean} [opts.paginated] Whether this listTable is server-paginated.
 */
export const useRecordNav = ({ listTable, idCol = 'uuid', currData, paginated = false }) => {
  const navigate = useNavigate();
  const { type } = useParams();
  const order = useStore((s) => s.tableViewOrder[listTable]);
  const page = useStore((s) => s.tableViewPage[listTable]);
  const setTableViewOrder = useStore((s) => s.setTableViewOrder);
  const currentId = currData?.[idCol];

  const [loading, setLoading] = useState({ prev: false, next: false });
  // Set when a table proves too large to enumerate, so the arrows stay
  // disabled instead of retrying the same oversized fetch on every click.
  const [tooLarge, setTooLarge] = useState(false);

  useEffect(() => { setTooLarge(false); }, [listTable]);

  const navigateTo = useCallback((nextId) => {
    // Mirrors SelectTable/PaginatedViewTable's handleRowSelected: every
    // row in a sub-typed listTable (e.g. Bag/Pottery) already shares the
    // current `:type` route param, so no per-row subCol lookup is needed.
    navigate(type ? `${type}/${nextId}` : `./${nextId}`);
  }, [navigate, type]);

  // What we can work out with no request: the neighbour's id, that there
  // is definitively none (first/last record), or its offset in a
  // paginated result set.
  const fromMemory = useMemo(() => {
    const pick = (direction) => {
      if (Array.isArray(order) && order.length) {
        const idx = order.indexOf(currentId);
        if (idx !== -1) {
          const n = direction === 'prev' ? idx - 1 : idx + 1;
          return n >= 0 && n < order.length ? { id: order[n] } : { end: true };
        }
      }
      if (paginated && page?.ids?.length && page.query) {
        const localIdx = page.ids.indexOf(currentId);
        if (localIdx !== -1) {
          const n = direction === 'prev' ? localIdx - 1 : localIdx + 1;
          if (n >= 0 && n < page.ids.length) return { id: page.ids[n] };
          const globalIdx = page.page * page.pageSize + localIdx;
          if (direction === 'prev' && globalIdx === 0) return { end: true };
          if (direction === 'next' && globalIdx === page.rowCount - 1) return { end: true };
          return { offset: direction === 'prev' ? globalIdx - 1 : globalIdx + 1 };
        }
      }
      return {};
    };
    return { prev: pick('prev'), next: pick('next') };
  }, [currentId, order, page, paginated]);

  // Fetch just the id column, in the view's own order, and cache it for
  // the rest of the session. Bounded, so an oversized table degrades to
  // disabled arrows rather than a huge download.
  const fetchOrder = useCallback(async () => {
    const [basePath, embeddedQuery] = String(listTable).split('?', 2);
    const qs = [embeddedQuery, `select=${idCol}`].filter(Boolean).join('&');
    const resp = await makeRequestRaw(
      'get',
      `${basePath}?${qs}`,
      {},
      { 'Range-Unit': 'items', 'Range': `0-${MAX_ENUMERABLE_ROWS - 1}`, 'Prefer': 'count=exact' },
    );
    const total = parseInt(String(resp.headers?.['content-range'] || '').split('/')[1], 10);
    if (Number.isFinite(total) && total > MAX_ENUMERABLE_ROWS) {
      setTooLarge(true);
      return null;
    }
    const ids = (Array.isArray(resp.data) ? resp.data : []).map((r) => r[idCol]);
    setTableViewOrder(listTable, ids);
    return ids;
  }, [listTable, idCol, setTableViewOrder]);

  const go = useCallback(async (direction) => {
    if (!currentId || !listTable) return;
    const memo = fromMemory[direction];
    if (memo.id) { navigateTo(memo.id); return; }
    if (memo.end) return;

    setLoading((s) => ({ ...s, [direction]: true }));
    try {
      if (memo.offset !== undefined) {
        const resp = await makeRequestRaw(
          'get',
          page.query,
          {},
          { 'Range-Unit': 'items', 'Range': `${memo.offset}-${memo.offset}`, 'Prefer': 'count=none' },
        );
        const row = Array.isArray(resp.data) && resp.data.length ? resp.data[0] : null;
        if (row) navigateTo(row[idCol]);
        return;
      }
      const ids = await fetchOrder();
      if (!ids) return;
      const idx = ids.indexOf(currentId);
      if (idx === -1) return;
      const n = direction === 'prev' ? idx - 1 : idx + 1;
      if (n >= 0 && n < ids.length) navigateTo(ids[n]);
    } catch (error) {
      console.error('useRecordNav lookup failed:', error);
    } finally {
      setLoading((s) => ({ ...s, [direction]: false }));
    }
  }, [currentId, listTable, idCol, fromMemory, page, fetchOrder, navigateTo]);

  // Disabled only when we know there's no neighbour, or can't find out.
  const disabled = (direction) => loading[direction]
    || fromMemory[direction].end === true
    || (tooLarge && !fromMemory[direction].id);

  return {
    prevDisabled: disabled('prev'),
    nextDisabled: disabled('next'),
    goPrev: () => go('prev'),
    goNext: () => go('next'),
  };
};
