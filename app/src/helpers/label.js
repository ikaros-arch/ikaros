/**
 * Label design — the single source of truth for what a printed label looks
 * like, shared by the Bag, Find and Object entry forms.
 *
 * This lives here, in the app that owns the data, rather than in the printing
 * companion (ikaros-niim). The companion is deliberately label-agnostic: it
 * receives a finished bitmap and prints it. That keeps every label decision —
 * which fields, what order, which module — in one place, lets different modules
 * have different labels without extending a shared format, and means the
 * on-screen preview and the printed label render from the same code and can't
 * drift apart.
 *
 * Layout matches the LabelPreview that has always been shown in these forms:
 *
 *     <siteCode>                                 <trench>
 *     <contextLabel>       ⚹ <asu>     ┌──────────┐
 *     <itemPrefix> <itemNumber>        │    QR    │
 *     <initials>     <dd/MMM/yyyy>     └──────────┘
 *
 * Row 1 spans the full width; the QR (the record's UUID) takes the band beside
 * the rows below it, so the site code and trench stay readable across a finds
 * room. With no `qrData` the rows use the whole width.
 *
 * The item row's wording comes from the **category**, not from which form you
 * are on: the New Bag form covers both bulk-find bags and samples, so it prints
 * "Pot bag 245", "Obsidian bag 245" or "Sample 245 flotation" as appropriate
 * (see `bagItemWording`). "SF" is for small finds only. The category is not
 * repeated after the number — the prefix already names the material.
 *
 * Objects carry no trench or ASU at all — NewObject's form doesn't collect them
 * — so they set `withProvenance: false` and print the three remaining rows.
 *
 * The **site code** ("D26") comes from the record, not from configuration — see
 * `siteCodeFor`. The wiki's label spec pairs it with the trench letter on one
 * line, "D26 A", which is what row 1 prints. See
 * `wiki/content/repository/Excavation Procedures/Bulk Finds.md` and
 * `Photography.md`.
 *
 * Everything here is pure: the geometry is computed against an injected text
 * measurer so it can be tested without a canvas. Canvas work lives in
 * labelPrint.js.
 */

/**
 * @typedef {Object} LabelFields
 * @property {string} [siteCode]   Site code from the record's area, e.g. "D26".
 * @property {string} itemNumber   `identifier` in the database — alphanumeric.
 * @property {string} category
 * @property {string} dateCollected ISO calendar date (YYYY-MM-DD).
 * @property {string} [itemPrefix] Row-3 prefix: "Pot bag", "SF", "Sample"…
 *   See bagItemWording(); finds use a plain "SF".
 * @property {string} [itemSuffix] Follows the number — the sample type, for
 *   categories recorded as samples. Empty for bulk-find bags and finds.
 * @property {string} [initials]   Collecting actor's initials; not all have them.
 * @property {boolean} [withProvenance] Default true. False drops the site code,
 *   trench and ASU row entirely, for records with no excavation context.
 * @property {string} [trench]
 * @property {string} [contextLabel]
 * @property {string} [asuLabel] `asu_label` from list_context_asu; normalised
 *   by formatAsuLabel() so only the ASU number prints, never the context twice.
 * @property {string} [qrData] What the QR code encodes — the record's UUID.
 *   Absent or empty means no QR, and the rows take the full width.
 * @property {'crate'} [kind] Set for an apothiki crate label (see crateRows):
 *   `projectText`, `year`, `itemNumber` (the crate number) and an optional
 *   `title`; none of the bag fields apply.
 * @property {string} [projectText] Crate labels: the project's title.
 * @property {string|number} [year] Crate labels: the year the crate was set up.
 * @property {string} [title] Crate labels: what the crate holds.
 */

/**
 * Render size and layout defaults.
 *
 * 576x360 keeps the B31's 1.6 print-area ratio but sits *above* the M2_H's
 * 560px printhead, so both printers scale the label **down** rather than up.
 * That matters for the QR: upscaling interpolates module edges, which then get
 * thresholded to 1 bit and can smear a code into an unscannable one.
 */
export const LABEL_DEFAULTS = {
  widthPx: 576,
  heightPx: 360,
  paddingPx: 12,
  gapPx: 12,
  maxFontPx: 72,
  minFontPx: 10,
  fontFamily: 'Helvetica, Arial, sans-serif',
  fontWeight: 'bold',
  borderPx: 0,
  /** Share of the label width the QR may take, at most. 0 disables it. */
  qrMaxFraction: 0.4,
  /** Which side the QR sits on: 'right' (default) or 'left'. */
  qrSide: 'right',
  /** Below this the code is likelier to fail scanning than to help — drop it. */
  qrMinSizePx: 64,
  /** Gap between the QR and the text column. */
  qrGapPx: 14,
  /** Error correction: L, M (default), Q or H. Higher survives more dirt. */
  qrEcc: 'M',
  /** Quiet-zone width in modules. The spec says 4. */
  qrQuietModules: 4,
  /** Put the item type on its own row above the number. */
  splitItemRow: false,
};

const ELLIPSIS = '…';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Format `YYYY-MM-DD` as `dd/MMM/yyyy`, matching the preview's
 * `format(date, 'dd/MMM/yyyy')`.
 *
 * Deliberately parses the string instead of going through `new Date(iso)`: a
 * bare ISO *date* parses as UTC midnight, which renders as the previous day
 * anywhere west of Greenwich. A bag collected on the 1st must not print as the
 * 31st. (The same class of bug already exists in transformers.js's date-range
 * parser.) Anything unparseable passes through rather than being guessed at —
 * printing the raw value is recoverable, printing a wrong date is not.
 *
 * @param {string} iso
 * @returns {string}
 */
export function formatLabelDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? '').trim());
  if (!match) return String(iso ?? '').trim();
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${match[3]}/${month}/${match[1]}` : String(iso).trim();
}

/**
 * Site code for row 1, e.g. "D26" — the site letter plus the two-digit season.
 *
 * Dhaskalio is "D", everything else on Keros is "K" (the wiki's full form adds a
 * polygon, "K18-P4"; deferred for now). The letter is decided by the area's
 * name, the year by the record's own date — so a reprint of a 2026 bag still
 * says D26 next season rather than picking up the current year.
 *
 * Returns "" when either input is unknown rather than guessing: an unresolved
 * area is not the same as "not Dhaskalio", and a wrong site code on a physical
 * bag is worse than a label the preview flags as incomplete.
 *
 * @param {unknown} areaName Area identifier and/or title.
 * @param {unknown} dateCollected ISO calendar date.
 * @returns {string}
 */
export function siteCodeFor(areaName, dateCollected) {
  const area = asText(areaName);
  const year = /^(\d{4})-\d{2}-\d{2}/.exec(asText(dateCollected))?.[1];
  if (!area || !year) return '';
  return `${/dhask/i.test(area) ? 'D' : 'K'}${year.slice(2)}`;
}

/** Marker placed before the ASU number when the data supplies none. */
const ASU_MARKER = '⚹';

/**
 * Row 2's right-hand side: the ASU marker and the ASU number alone — "⚹ 2".
 *
 * Row 2 already prints the context on the left, so the ASU side must not repeat
 * it: the label reads "4   ⚹ 2", not "4   ⚹ 4*2". The wiki writes this pair as
 * "23 ∗5".
 *
 * `api.list_context_asu` defines `asu_label` as `'⚹ ' || asu.identifier`, so
 * correct data already arrives in the wanted shape and this is a no-op. It
 * exists for **legacy records** where the identifier was entered as the
 * composite "4*2" (seen in one older trench; new trenches are clean), which
 * would otherwise print the context twice. Takes whatever follows the last "*"
 * and keeps the marker the data used — substituting a marker glyph risks a
 * character the label font can't print. Idempotent: "⚹ 2" in, "⚹ 2" out.
 *
 * @param {unknown} value `asu_label` from list_context_asu.
 * @returns {string}
 */
export function formatAsuLabel(value) {
  const raw = asText(value);
  if (!raw) return '';
  const [, marker = '', body = ''] = /^([^\p{L}\p{N}]*)(.*)$/u.exec(raw) ?? [];
  const asuNumber = body.includes('*') ? body.slice(body.lastIndexOf('*') + 1) : body;
  const prefix = marker.trim() || ASU_MARKER;
  return asuNumber.trim() ? `${prefix} ${asuNumber.trim()}` : prefix;
}

/**
 * Row-3 wording for bulk-find bags whose label text isn't simply
 * "<category> bag" — from the wiki's label spec (Excavation Procedures/Bulk
 * Finds.md). Keyed on the vocabulary term's label, lower-cased.
 */
export const BAG_WORDING = {
  pottery: 'Pot bag',
  obsidian: 'Obsidian bag',
  shell: 'Shell bag',
  'animal bone': 'Bone bag',
};

/**
 * Categories recorded as samples rather than bulk-find bags. These print
 * "Sample <n> <type>" instead of "<material> bag <n>" — the wiki's
 * "Sample number & type" field.
 *
 * NOT exhaustive-by-construction: the real vocabulary lives in `vocab.terms`
 * in the database, so anything absent here falls back to "<Label> bag <n>",
 * which is visible in the preview rather than silently wrong.
 */
export const SAMPLE_CATEGORIES = new Set([
  'flotation',
  'phytolith',
  'radiocarbon',
  'residue',
  'micromorphology',
  'soil chemistry',
]);

/**
 * Work out the item-row prefix and suffix for a bag of a given category.
 *
 * Bags and samples both come through the New Bag form, so the wording is
 * decided by the category rather than by which form you are on.
 *
 * @param {string} categoryLabel The vocabulary term's label, e.g. "Pottery".
 * @returns {{itemPrefix: string, itemSuffix: string}}
 */
export function bagItemWording(categoryLabel) {
  const label = asText(categoryLabel);
  const key = label.toLowerCase();
  if (SAMPLE_CATEGORIES.has(key)) return { itemPrefix: 'Sample', itemSuffix: label };
  if (BAG_WORDING[key]) return { itemPrefix: BAG_WORDING[key], itemSuffix: '' };
  return { itemPrefix: label ? `${label} bag` : 'Bag', itemSuffix: '' };
}

/**
 * Normalise a field value to trimmed text.
 *
 * Numbers are values too. Bag numbers and context labels come back from
 * PostgREST as numerics, and a strict `typeof === 'string'` check reported a
 * fully filled-in bag as "no value for: itemNumber, contextLabel" while the
 * canvas rendered them perfectly happily — the canvas coerces, the check didn't.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function asText(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

/** Always required, whatever the record type. */
const ALWAYS_REQUIRED = ['itemNumber', 'category', 'dateCollected'];
/**
 * Additionally required when the label carries excavation context. The site
 * code belongs here rather than in ALWAYS_REQUIRED because it is derived from
 * the trench's area — a record with no trench has no site code to print, and
 * demanding one would make such a label impossible to produce.
 */
const PROVENANCE_REQUIRED = ['siteCode', 'trench'];

/**
 * Expected on a label with provenance, but not required: a surface find has
 * no context or ASU, and about a quarter of the bags and finds in the database
 * have none. Missing ones are a warning (labelWarnings) and print as a blank
 * row-2 side; they never block printing.
 */
const PROVENANCE_EXPECTED = ['contextLabel', 'asuLabel'];

/**
 * Which fields a label of this shape needs before it's worth printing.
 * @param {Partial<LabelFields>} fields
 */
export function requiredLabelFields(fields) {
  if (fields?.kind === 'crate') return CRATE_REQUIRED;
  return fields?.withProvenance === false ? ALWAYS_REQUIRED : [...ALWAYS_REQUIRED, ...PROVENANCE_REQUIRED];
}

/** A crate label needs its number, project and year; the title is optional. */
const CRATE_REQUIRED = ['itemNumber', 'projectText', 'year'];

/**
 * Expected fields that are blank: worth a warning next to the print button,
 * but the label still prints. Empty for crates and labels without provenance.
 *
 * @param {Partial<LabelFields>} fields
 * @returns {string[]}
 */
export function labelWarnings(fields) {
  if (fields?.kind === 'crate' || fields?.withProvenance === false) return [];
  return PROVENANCE_EXPECTED.filter((key) => asText(fields?.[key]) === '');
}

/** How a label field is named in a message to the user. */
export const LABEL_FIELD_NAMES = {
  itemNumber: 'number',
  category: 'category',
  dateCollected: 'date collected',
  siteCode: 'site code',
  trench: 'trench',
  contextLabel: 'context',
  asuLabel: 'ASU',
  projectText: 'project',
  year: 'year',
};

/** "context and ASU" — field keys as a phrase for a message. */
export function labelFieldList(keys) {
  const names = keys.map((k) => LABEL_FIELD_NAMES[k] ?? k);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Names of required fields that are missing or blank; empty means printable.
 * The caller decides what to do — the New Bag form blocks on it, while a
 * reprint from an old record may want to go ahead regardless.
 *
 * @param {Partial<LabelFields>} fields
 * @returns {string[]}
 */
export function missingLabelFields(fields) {
  return requiredLabelFields(fields).filter((key) => asText(fields?.[key]) === '');
}

/**
 * The label's rows, in print order: left/right pairs plus one full-width line.
 * Four rows normally, three without provenance.
 *
 * @param {LabelFields} fields
 */
export function labelRows(fields, options = {}) {
  if (fields?.kind === 'crate') return crateRows(fields);
  // A record without provenance prints neither the trench nor the ASU row, even
  // if stray values are passed in: they'd be meaningless on that record, and a
  // wrong provenance on a finds label is worse than none.
  const withProvenance = fields.withProvenance !== false;
  const rows = [
    {
      kind: 'pair',
      left: withProvenance ? asText(fields.siteCode) : '',
      right: withProvenance ? asText(fields.trench) : '',
    },
  ];
  if (withProvenance) {
    rows.push({ kind: 'pair', left: asText(fields.contextLabel), right: formatAsuLabel(fields.asuLabel) });
  }
  rows.push(...itemRows(fields, options.splitItemRow));
  rows.push({ kind: 'pair', left: asText(fields.initials), right: formatLabelDate(fields.dateCollected) });
  return rows;
}

/**
 * The item row(s): "Pot bag 245", "Obsidian bag 245", "SF 245",
 * "Sample 245 flotation".
 *
 * The prefix already names the material, so the category is NOT repeated after
 * the number — the wiki writes "Pot bag 245", not "Pot bag 245, Pottery".
 * Samples are the exception: there the wiki's field is "Sample number & type"
 * ("Sample 245 flotation intensive"), so the type follows the number.
 *
 * `splitItemRow` puts the type on its own line above the number. Worth having
 * once a QR code narrows the text column: one wide row has to shrink to fit,
 * whereas two short ones can each stay large.
 *
 * @param {LabelFields} fields
 * @param {boolean} [splitItemRow]
 */
function itemRows(fields, splitItemRow) {
  const prefix = asText(fields.itemPrefix) || 'Bag';
  const suffix = asText(fields.itemSuffix);
  const number = asText(fields.itemNumber);
  if (splitItemRow) {
    return [
      { kind: 'full', text: prefix },
      { kind: 'full', text: `${number}${suffix ? ` ${suffix}` : ''}`.trim() },
    ];
  }
  return [{ kind: 'full', text: `${prefix} ${number}${suffix ? ` ${suffix}` : ''}`.trim() }];
}

/**
 * An apothiki crate label (wiki: Excavation Procedures/Apothiki):
 *
 *     <project title>                    <year>
 *     <crate number>            ┌──────────┐
 *     <title>                   │    QR    │
 *                               └──────────┘
 *
 * The number prints alone, without the word "Crate": it is on a crate, and
 * the bare number gets the largest font in the narrowed column beside the QR
 * — it is what is read across a room. A blank title drops its row, so the
 * number gets the extra height.
 *
 * @param {LabelFields} fields
 */
function crateRows(fields) {
  const rows = [
    { kind: 'pair', left: asText(fields.projectText), right: asText(fields.year) },
    { kind: 'full', text: asText(fields.itemNumber) },
  ];
  const title = asText(fields.title);
  if (title) rows.push({ kind: 'full', text: title });
  return rows;
}

/**
 * Split `available` between two strings of natural widths `natLeft`/`natRight`.
 *
 * When both fit, both get their natural width. When they don't, the *longer*
 * one gives up the space — splitting proportionally would truncate a short code
 * like "D26" into nothing beside a long context label.
 */
function shareWidth(natLeft, natRight, available) {
  if (natLeft + natRight <= available) return [natLeft, natRight];
  const half = available / 2;
  if (natLeft <= half) return [natLeft, available - natLeft];
  if (natRight <= half) return [available - natRight, natRight];
  return [half, half];
}

/** Shorten `text` with an ellipsis until it measures at most `maxWidth`. */
function ellipsize(text, fontPx, maxWidth, measure) {
  if (measure(text, fontPx) <= maxWidth) return text;
  for (let len = text.length - 1; len > 0; len--) {
    const candidate = text.slice(0, len) + ELLIPSIS;
    if (measure(candidate, fontPx) <= maxWidth) return candidate;
  }
  return ELLIPSIS;
}

/** Largest font size in [min, max] for which `fits` holds, else `min`. */
function largestFontThatFits(min, max, fits) {
  for (let fontPx = Math.floor(max); fontPx >= min; fontPx--) {
    if (fits(fontPx)) return fontPx;
  }
  return min;
}

/**
 * Place every field on the label.
 *
 * Each row is sized independently: it takes the largest font that fits its own
 * content, down to `minFontPx`, and is ellipsized only if even that is too
 * wide. Per-row rather than uniform sizing because one long context label
 * shouldn't shrink the bag number — that's the field read across a finds room.
 *
 * @param {LabelFields} fields
 * @param {(text: string, fontPx: number) => number} measure
 * @param {Partial<typeof LABEL_DEFAULTS>} [options]
 */
export function layoutLabel(fields, measure, options = {}) {
  const o = { ...LABEL_DEFAULTS, ...options };
  const rows = labelRows(fields, o);
  const innerX = o.paddingPx;
  const innerWidth = Math.max(1, o.widthPx - 2 * o.paddingPx);
  const innerHeight = Math.max(1, o.heightPx - 2 * o.paddingPx);
  const rowHeight = innerHeight / rows.length;

  const qr = computeQrBox(fields, o, { innerX, innerWidth, innerHeight, rowHeight });

  const texts = [];
  let truncated = false;

  rows.forEach((row, index) => {
    const centreY = o.paddingPx + rowHeight * (index + 0.5);
    // Row 1 keeps the full width; the QR sits beside everything below it.
    const beside = qr && index > 0;
    const colX = beside && qr.side === 'left' ? innerX + qr.size + o.qrGapPx : innerX;
    const colWidth = beside ? Math.max(1, innerWidth - qr.size - o.qrGapPx) : innerWidth;
    // Leave leading between rows so ascenders/descenders don't collide.
    const rowFontCap = Math.min(o.maxFontPx, rowHeight * 0.78);

    if (row.kind === 'full') {
      const fontPx = largestFontThatFits(o.minFontPx, rowFontCap, (f) => measure(row.text, f) <= colWidth);
      const text = ellipsize(row.text, fontPx, colWidth, measure);
      if (text !== row.text) truncated = true;
      texts.push({ text, x: colX, y: centreY, fontPx, align: 'left', truncated: text !== row.text });
      return;
    }

    const available = Math.max(1, colWidth - o.gapPx);
    const fontPx = largestFontThatFits(
      o.minFontPx,
      rowFontCap,
      (f) => measure(row.left, f) + measure(row.right, f) <= available
    );
    const [leftWidth, rightWidth] = shareWidth(measure(row.left, fontPx), measure(row.right, fontPx), available);
    const left = ellipsize(row.left, fontPx, leftWidth, measure);
    const right = ellipsize(row.right, fontPx, rightWidth, measure);
    if (left !== row.left || right !== row.right) truncated = true;

    texts.push({ text: left, x: colX, y: centreY, fontPx, align: 'left', truncated: left !== row.left });
    texts.push({
      text: right,
      x: colX + colWidth,
      y: centreY,
      fontPx,
      align: 'right',
      truncated: right !== row.right,
    });
  });

  return { widthPx: o.widthPx, heightPx: o.heightPx, texts, qr, truncated };
}

/**
 * Where the QR code goes, or null when there's nothing to encode.
 *
 * It occupies the band beside every row *except the first*: the site code and
 * trench stay full width and legible across a finds room, and the QR takes the
 * space the remaining rows don't need. Square, capped by both the band height
 * and `qrMaxFraction` of the label width, and vertically centred in the band.
 *
 * Only the box is computed here — the module matrix is drawn by labelPrint.js,
 * which snaps modules to whole pixels. That keeps this file pure and free of the
 * QR dependency.
 */
function computeQrBox(fields, o, { innerX, innerWidth, innerHeight, rowHeight }) {
  const data = asText(fields.qrData);
  if (!data || o.qrMaxFraction <= 0) return null;

  const bandY = o.paddingPx + rowHeight;
  const bandHeight = Math.max(0, innerHeight - rowHeight);
  const size = Math.floor(Math.min(bandHeight, innerWidth * o.qrMaxFraction));
  // Too small to scan is worse than absent: the rows get the width back.
  if (size < o.qrMinSizePx) return null;

  return {
    data,
    size,
    side: o.qrSide === 'left' ? 'left' : 'right',
    x: o.qrSide === 'left' ? innerX : innerX + innerWidth - size,
    y: bandY + Math.floor((bandHeight - size) / 2),
  };
}

/**
 * Label fields for a bag or find **record**: the one mapping from a row to
 * what its label says. The New Bag and New Find forms use it for the label
 * they print at creation, and a record page uses it to reprint, so a
 * replacement label cannot come out different from the original.
 *
 * The site code ("D26") is derived from the record, not configured: the letter
 * comes from the trench's area (D for Dhaskalio, else K), and the season from
 * the record's own date. The wiki's label spec pairs it with the trench letter
 * as "D26 A".
 *
 * Bags and samples share the bag record, so the item-row wording comes from the
 * category ("Pot bag 245", "Sample 245 flotation"). Finds print "SF".
 *
 * @param {object} record A row (or form state) with uuid, trench, asu,
 *   identifier, date_collected, created_by and bag_category / artefact_category.
 * @param {'bag'|'find'} kind
 * @param {{trenches?: object[], areas?: object[], ASUs?: object[],
 *          terms?: object, actors?: object[]}} lookups The store's lists.
 */
export function recordLabelFields(record, kind, { trenches = [], areas = [], ASUs = [], terms = {}, actors = [] } = {}) {
  const trench = trenches.find((t) => t.uuid === record?.trench);
  const area = areas.find((a) => a.uuid === trench?.area);
  const areaName = [area?.identifier, area?.title].filter(Boolean).join(' ');
  const asu = ASUs.find((a) => a.value === record?.asu);
  const type = kind === 'find'
    ? terms?.artefact_category?.find((t) => t.value === record?.artefact_category)
    : terms?.bag_category?.find((t) => t.value === record?.bag_category);
  const actor = actors.find((a) => a.uuid === record?.created_by);
  const wording = kind === 'find' ? { itemPrefix: 'SF', itemSuffix: '' } : bagItemWording(type?.label);
  return {
    siteCode: siteCodeFor(areaName, record?.date_collected),
    trench: trench?.identifier ?? '',
    contextLabel: asu?.context_label ?? '',
    asuLabel: asu?.asu_label ?? '',
    itemNumber: record?.identifier ?? '',
    // The record's UUID as a QR, so the bag scans straight back to its record
    // (and into a crate, through api.apothiki_lookup).
    qrData: record?.uuid ?? '',
    ...wording,
    category: type?.label ?? '',
    initials: actor?.initials ?? '',
    dateCollected: record?.date_collected ?? '',
  };
}
