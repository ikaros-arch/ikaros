/**
 * Route helpers for excavation map popups.
 *
 * Maps a (recordType, row) pair to the app route that should be opened
 * from a map popup's "Open record" button. Returns `null` when there
 * is no canonical destination (e.g. an ASU without parent context info).
 *
 * `row` is whatever properties the OL feature carries — typically the
 * row returned by the list/edit view that loaded the layer. Missing
 * fields just degrade to a null route, never throw.
 *
 * Paths are spelt by helpers/recordRoutes.js, the same as every other link
 * to a record page (#60).
 */

import { recordPath, termLabel } from 'helpers/recordRoutes';

export function buildRecordRoute(recordType, row, { bagCategoryTerms } = {}) {
  if (!row) return null;
  const uuid = row.uuid;
  switch (recordType) {
    case 'Trench':
      return uuid ? `/Trench/${uuid}` : null;
    case 'Find':
      return uuid ? `/Find/${uuid}` : null;
    case 'Topo':
      return uuid ? `/Topo/${uuid}` : null;
    case 'Project':
      return uuid ? `/Project/${uuid}` : null;
    case 'Area':
      return uuid ? `/Area/${uuid}` : null;
    case 'Context':
      // Context geometry from `geom_contexts` carries the parent context
      // uuid + type. Direct context rows would carry uuid + context_type.
      // Without a type the path is `/Context/<uuid>`, which Context.jsx
      // resolves by looking the type up.
      return recordPath('Context', row.context_type, row.context_uuid || uuid);
    case 'Asu':
      // ASUs have no own page — route to the parent context.
      return recordPath('Context', row.context_type, row.context_uuid);
    case 'Bag': {
      // Bag pages live under `/Bag/<Category>/<uuid>`. Prefer the
      // pre-resolved label on the row (from `list_bags.bag_category_text`);
      // otherwise look the category uuid up in the vocab terms store. The
      // label, never `text_value`: "bone_animal" names an edit view, not a
      // page. A bag with no category gets `/Bag/<uuid>`, which Bag.jsx
      // resolves to its generic view.
      const category = row.bag_category_text
        || termLabel(bagCategoryTerms, row.bag_category);
      return recordPath('Bag', category, uuid);
    }
    default:
      return null;
  }
}

/**
 * Build a `thumbnailQuery` for MapPopup based on the record type.
 * Returns null when no obvious photo source exists for the record.
 */
export function buildThumbnailQuery(recordType, row) {
  if (!row?.uuid) return null;
  switch (recordType) {
    case 'Trench':
      return { table: 'list_photo_field',
               filter: `trenches=cs.{"${row.uuid}"}`,
               subtype: 'field' };
    case 'Context':
      return { table: 'list_photo_field',
               filter: `parent_context=cs.{"${row.context_uuid || row.uuid}"}`,
               subtype: 'field' };
    case 'Asu':
      return { table: 'list_photo_field',
               filter: `parent_asu=cs.{"${row.uuid}"}`,
               subtype: 'field' };
    case 'Find':
      return { table: 'list_photo_find',
               filter: `find=eq.${row.uuid}`,
               subtype: 'find' };
    case 'Bag':
      return { table: 'list_photo_bag',
               filter: `bag=eq.${row.uuid}`,
               subtype: 'bag' };
    default:
      return null;
  }
}
