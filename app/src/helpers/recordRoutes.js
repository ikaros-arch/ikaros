/**
 * Record routes: the one place that turns a category label into a URL
 * segment, and a URL segment back into a page config (#60).
 *
 * Typed record pages live at `/<Page>/<Category>/<uuid>` (`/Bag/AnimalBone/…`,
 * `/Context/GraveFill/…`). Before this module three different rules built
 * the category segment — `getAddressString` ("Animalbone"), raw
 * `encodeURIComponent` ("Animal%20bone") and `text_value` ("Bone_animal") —
 * while the pages normalised only their own config side when matching, so
 * any label with a space, and any label that differed from the config's
 * spelling, opened the overview list instead of the record.
 *
 * Build links with `categorySlug` / `recordPath`, match them with
 * `findConfig`. Both normalise the same way, so a link built here always
 * opens the page that `findConfig` picks.
 */

/**
 * The comparison key for a label, slug or config type: case, spaces,
 * underscores and hyphens ignored.
 *
 * @param {*} value
 * @returns {string}
 */
function routeKey(value) {
  return String(value ?? '').replace(/[\s_-]+/g, '').toLowerCase();
}

/**
 * The URL segment for a category label: words joined in PascalCase, the
 * same spelling the menus use ("Animal bone" → "AnimalBone",
 * "Grave fill" → "GraveFill", "Pottery" → "Pottery").
 *
 * @param {*} label - A vocabulary label (or anything with a string form).
 * @returns {string} The segment, or '' for an empty label.
 */
export function categorySlug(label) {
  return String(label ?? '')
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
}

/**
 * The absolute path of a record page.
 *
 * Without a category the path is `/<page>/<id>`, which the typed pages
 * answer by looking the category up and redirecting (see
 * `hooks/useTypeRedirect.js`).
 *
 * @param {string} page - The top-level route, e.g. "Bag" or "/Bag".
 * @param {*} category - The record's category label, or null.
 * @param {string|number} id - The record id.
 * @returns {string|null} The path, or null without an id.
 */
export function recordPath(page, category, id) {
  if (id === undefined || id === null || id === '') return null;
  const base = `/${String(page).replace(/^\/+|\/+$/g, '')}`;
  const slug = categorySlug(category);
  return slug ? `${base}/${slug}/${id}` : `${base}/${id}`;
}

/**
 * The page config whose `type` matches a URL segment, normalising both
 * sides the same way.
 *
 * @param {Array<{type: string}>} configs
 * @param {string} [param] - The route's `:type` param.
 * @returns {Object|undefined}
 */
export function findConfig(configs, param) {
  if (!param || !Array.isArray(configs)) return undefined;
  const key = routeKey(param);
  return configs.find((config) => routeKey(config.type) === key);
}

/**
 * The label of a vocabulary term, looked up by its value (uuid). Links use
 * the label, never `text_value`: `text_value` is the machine name that picks
 * an edit view (`edit_bag_bone_animal`), not the page's category.
 *
 * @param {Array<{value: string, label: string}>} terms
 * @param {string} value
 * @returns {string|null}
 */
export function termLabel(terms, value) {
  if (!value || !Array.isArray(terms)) return null;
  return terms.find((term) => term.value === value)?.label ?? null;
}

/**
 * Where `/<page>/<uuid>` (a record link without its category) should go,
 * given what the category lookup found.
 *
 * @param {Object} args
 * @param {string} args.page - The top-level route, e.g. "Bag".
 * @param {string} args.id - The record uuid from the URL.
 * @param {{category: (string|null)}|undefined} args.found - The lookup
 *   result: undefined when there is no such record (or the lookup failed),
 *   otherwise the record's category label, which may be null.
 * @param {Array<{type: string}>} [args.configs] - The page's configs. A
 *   category none of them matches is treated like no category, so the
 *   redirect never lands on a page that would show the overview instead.
 * @param {string} [args.fallbackCategory] - The page to use for a record
 *   with no (known) category (Bag: "Uncategorised"). Without one such a
 *   record is treated as not found.
 * @returns {string|null} The path to replace the URL with, or null when
 *   the page should show its not-found state. Never `/<page>/<id>` again,
 *   which would redirect forever.
 */
export function redirectTarget({ page, id, found, configs, fallbackCategory }) {
  if (!found) return null;
  let category = found.category || null;
  if (category && configs && !findConfig(configs, category)) category = null;
  category = category || fallbackCategory;
  return category ? recordPath(page, category, id) : null;
}

/**
 * The base path for a table's link icon (`linkColDef`): `path` plus the
 * row's category segment, with no trailing slash. A row without a category
 * gets the bare base (`/Bag`), so the link becomes `/Bag/<uuid>` and the
 * page's redirect finds the category, instead of `/Bag/null/<uuid>`.
 *
 * @param {string} path - The column's base path, e.g. "/Bag/". Empty keeps
 *   the result relative to the current page.
 * @param {*} [category] - The row's category label.
 * @returns {string}
 */
export function linkBasePath(path, category) {
  const slug = categorySlug(category);
  const base = String(path ?? '').replace(/\/+$/, '');
  if (!base) return slug; // no base: stays relative ("AnimalBone"), as before
  return slug ? `${base}/${slug}` : base;
}
