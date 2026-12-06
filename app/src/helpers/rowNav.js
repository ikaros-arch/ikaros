import { categorySlug } from 'helpers/recordRoutes';

/**
 * Builds the path a table navigates to when one of its rows is clicked.
 *
 * Without `recordPath` the result is *relative* ("Pottery/<id>", "./<id>"),
 * which React Router resolves against the current route. That is right for
 * the record drawer on a list page (on /Bag it lands on /Bag/Pottery/<id>),
 * but wrong for a table embedded in another record's page: a bag list on
 * /Trench/<id> resolved to /Trench/Pottery/<id> and 404'd (#60).
 *
 * Tables that always list one kind of record pass `recordPath` (e.g. "/Bag")
 * to get an absolute path that is correct wherever they are rendered.
 *
 * @param {Object} args
 * @param {string|number} args.id - The record identifier for the row.
 * @param {string} [args.sub] - The row's subtype label (e.g. "Pottery", "Animal bone"),
 *   turned into a URL segment by `categorySlug` ("AnimalBone").
 * @param {string} [args.type] - The current route's `:type` param, used when the row has no subtype
 *   (relative paths only).
 * @param {string} [args.recordPath] - Absolute base path for the record type (e.g. "/Bag").
 * @returns {string|null} The path to navigate to, or null if there is no id.
 */
export function rowNavPath({ id, sub, type, recordPath }) {
  if (id === undefined || id === null || id === '') return null;
  const subSegment = categorySlug(sub) || null;

  if (recordPath) {
    // The route's :type belongs to the page the table sits on, which may be
    // a different kind of record, so only the row's own subtype is used.
    const base = recordPath.replace(/\/+$/, '');
    return subSegment ? `${base}/${subSegment}/${id}` : `${base}/${id}`;
  }
  const segment = subSegment || type;
  return segment ? `${segment}/${id}` : `./${id}`;
}
