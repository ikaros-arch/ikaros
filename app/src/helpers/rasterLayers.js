/**
 * Rasters as layers on the trench, context and photogrammetry maps (#71):
 * which rasters belong on a map, which are on to begin with, and how they are
 * listed and stacked. No map and no network here.
 *
 * Two ideas carry it:
 *
 *   LEVEL  what a raster is a picture of, read from the most specific thing
 *          it is linked to: contexts/ASUs, else a trench, else an area. An
 *          area raster (a drone orthophoto of the whole site) is a background
 *          for every map in that area.
 *
 *   DATE   a map shows the ground as of one date. A context's map starts at
 *          the day the context was closed, since a later orthophoto shows the
 *          ground after it was dug away; every other map starts at the latest
 *          raster. The date slider moves that date and nothing else.
 */
import { geometryExtent, rasterKind } from 'helpers/raster';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuids = (values) => [...new Set((Array.isArray(values) ? values : [values]).filter((v) => typeof v === 'string' && UUID_RE.test(v)))];

/** The columns a map needs to list and draw a raster. */
export const MAP_RASTER_COLUMNS = 'uuid,identifier,title,filename,raster_type_text,recorded_at,created_at,'
  + 'parent_media,parent_media_text,area,trench,contexts,geom,file_metadata,status_text_value';

/**
 * The list_raster query for the ready rasters that may belong on a map of
 * `scope`, or null when the scope names nothing to look for:
 *
 *   { parentMedia }              the rasters made from one photogrammetry record
 *   { trench, contexts, area }   those recorded for the trench, for any of the
 *                                contexts/ASUs (a raster's `contexts` holds ASU
 *                                uuids), or for the area and no trench
 *   { area }                     an area's own rasters: those of no trench
 *   { all: true }                every ready raster (the /Map page)
 *
 * Only ready rasters with a footprint: the others cannot be drawn. Values
 * that are not uuids are dropped, since they go into the query as they are.
 * The answer is wider than the map needs (see placeMapRasters).
 */
export function mapRastersQuery(scope) {
  const conditions = [];
  const [parent] = uuids(scope?.parentMedia);
  if (scope?.all === true) {
    // Nothing to narrow by: the status and footprint conditions below are the whole query.
  } else if (parent) {
    conditions.push(`parent_media=eq.${parent}`);
  } else {
    const [trench] = uuids(scope?.trench);
    const [area] = uuids(scope?.area);
    const contexts = uuids(scope?.contexts ?? []);
    const either = [];
    if (trench) either.push(`trench.eq.${trench}`);
    if (contexts.length) either.push(`contexts.ov.{${contexts.join(',')}}`);
    if (!either.length && !area) return null;
    if (!either.length) conditions.push(`area=eq.${area}`, 'trench=is.null');
    else {
      if (area) either.push(`and(area.eq.${area},trench.is.null)`);
      conditions.push(either.length === 1 ? either[0].replace('.', '=') : `or=(${either.join(',')})`);
    }
  }
  return `list_raster?${[...conditions, 'status_text_value=eq.ready'].join('&')}&geom=not.is.null`
    + `&select=${MAP_RASTER_COLUMNS}&order=recorded_at.desc.nullslast,created_at.desc`;
}

/** What a raster is a picture of: 'context', 'trench' or 'area'; null when it is linked to none. */
export function rasterLevel(row) {
  if (Array.isArray(row?.contexts) && row.contexts.length) return 'context';
  if (row?.trench) return 'trench';
  if (row?.area) return 'area';
  return null;
}

const instant = (value) => {
  const at = typeof value === 'string' && value ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? at : null;
};

/**
 * The rasters that belong on the map of `scope`, each with its `level` and
 * `at`: when the ground was recorded, in milliseconds, or null when nobody
 * has said. The date is the raster's own, else that of the photogrammetry
 * session it was made from (`sessionDates`: session uuid -> recorded_at).
 * When the record was created is never used: that is the day of the upload.
 *
 *   photogrammetry map   everything asked for, as level 'session'
 *   context map          rasters linked to the context or its ASUs, and the
 *                        area's; NOT the rest of the trench's
 *   trench map           every raster of the trench, and the area's
 *   area map             the area's own
 *   whole-project map    every raster, at its own level
 */
export function placeMapRasters(rows, scope, sessionDates = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row && row.uuid && geometryExtent(row.geom));
  const dated = (row, level) => ({
    ...row, level, at: instant(row.recorded_at) ?? instant(sessionDates?.[row.parent_media]),
  });
  if (scope?.parentMedia) return list.map((row) => dated(row, 'session'));
  if (scope?.all === true) return list.filter(rasterLevel).map((row) => dated(row, rasterLevel(row)));
  const contexts = new Set(scope?.contexts ?? []);
  const placed = [];
  for (const row of list) {
    const level = rasterLevel(row);
    const ours = level === 'area'
      ? Boolean(scope?.area) && row.area === scope.area
      : (Boolean(scope?.trench) && row.trench === scope.trench) || (row.contexts || []).some((c) => contexts.has(c));
    if (ours) placed.push(dated(row, level));
  }
  return placed;
}

/** What a raster is called in a list of layers. */
export function rasterLabel(row) {
  return row?.title || row?.identifier || row?.filename || 'Raster';
}

const two = (n) => String(n).padStart(2, '0');
/** The calendar day of an instant, where the viewer is. */
export function dayLabel(at) {
  if (at === null || at === undefined) return null;
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * The last moment a context (or trench) was open, from its `excavation_period`
 * as PostgREST gives a daterange: "[2026-05-06,2026-05-09)" was closed on the
 * 8th. Null when there is no closing date: not filled in, or still open.
 */
export function periodEnd(range) {
  const found = typeof range === 'string' && /^[[(][^,]*,\s*"?(\d{4})-(\d{2})-(\d{2})"?([\])])$/.exec(range.trim());
  if (!found) return null;
  const [, y, m, d, bracket] = found;
  const day = new Date(Number(y), Number(m) - 1, Number(d) + (bracket === ']' ? 1 : 0));
  return day.getTime() - 1;
}

/**
 * The stops of the date slider: one per day on which a raster of this map was
 * recorded, oldest first. `at` is the latest instant of that day's rasters,
 * so "as of this stop" includes all of them.
 */
export function rasterSteps(rows) {
  const days = new Map();
  for (const row of rows || []) {
    if (row.at === null || row.at === undefined) continue;
    const label = dayLabel(row.at);
    days.set(label, Math.max(days.get(label) ?? -Infinity, row.at));
  }
  return [...days].map(([label, at]) => ({ label, at })).sort((a, b) => a.at - b.at);
}

/**
 * Where the slider starts: the last stop on or before `asOf` (null: the last
 * stop). When every raster is later than `asOf`, the first stop: the earliest
 * view of the ground there is.
 */
export function stepIndexFor(steps, asOf) {
  if (!steps.length) return -1;
  if (asOf === null || asOf === undefined) return steps.length - 1;
  let index = 0;
  steps.forEach((step, i) => { if (step.at <= asOf) index = i; });
  return index;
}

/** The levels that are switched on to begin with, per kind of map. */
export function defaultLevels(scope) {
  if (scope?.context) return ['context', 'area'];
  if (scope?.trench) return ['trench', 'area'];
  if (scope?.area || scope?.all === true) return ['area'];
  return [];
}

/**
 * The levels of which a map shows EVERY image up to its date, not only the
 * newest: on a trench's map the context orthophotos are pieces of one picture
 * of the trench, each of another part, laid down as the excavation went on.
 */
export function mosaicLevels(scope) {
  return scope?.trench || scope?.all === true ? ['context'] : [];
}

/**
 * The rasters to switch on for a map showing the ground as of `asOf` (null:
 * no limit): for each of `levels`, the newest image recorded on or before
 * that date, together with the other images of the same photogrammetry
 * session (a large orthophoto delivered as tiles is several records of one
 * session). Elevation models are left off: under an orthophoto they cannot be
 * seen and still cost tile requests. Where no image of a level has a date at
 * all, the first one listed (the newest record) stands in.
 *
 * For a level in `mosaic`, every image recorded on or before the date (all of
 * them, where none has a date).
 *
 * Area and trench rasters are chosen per area and per trench: a map that
 * spans several (the /Map page) shows each one's own newest picture, not
 * only the newest of all. On a map of one area or trench this changes nothing.
 */
export function defaultShown(rows, levels, asOf = null, mosaic = []) {
  const on = [];
  const partOf = (level, row) => (level === 'area' ? row.area : level === 'trench' ? row.trench : null) ?? null;
  for (const level of levels) {
    const ofLevel = (rows || []).filter((row) => row.level === level && rasterKind(row) === 'image');
    const parts = mosaic.includes(level) ? [null] : [...new Set(ofLevel.map((row) => partOf(level, row)))];
    for (const part of parts) {
      const images = mosaic.includes(level) ? ofLevel : ofLevel.filter((row) => partOf(level, row) === part);
      on.push(...chooseImages(images, asOf, mosaic.includes(level)));
    }
  }
  return on;
}

/** The images to switch on from one group of candidates (see defaultShown). */
function chooseImages(images, asOf, mosaic) {
  const anyDated = images.some((row) => row.at !== null && row.at !== undefined);
  const inTime = images
    .filter((row) => row.at !== null && row.at !== undefined && (asOf === null || row.at <= asOf))
    .sort((x, y) => y.at - x.at);
  if (mosaic) return (anyDated ? inTime : images).map((row) => row.uuid);
  const pick = anyDated ? inTime[0] : images[0];
  if (!pick) return [];
  const unit = (row) => row.parent_media || row.uuid;
  return images.filter((row) => unit(row) === unit(pick)).map((row) => row.uuid);
}

const GROUPS = [
  { level: 'context', label: (scope) => (scope?.context ? 'This context' : 'Contexts') },
  { level: 'trench', label: (scope) => (scope?.all === true ? 'Trenches' : 'Trench') },
  { level: 'session', label: () => 'From this record' },
  { level: 'area', label: (scope) => (scope?.all === true ? 'Areas' : 'Area') },
];

/**
 * The rasters of a map as a list of groups, one per level, the most specific
 * first. Within a group the rows keep the order given.
 *
 *   [{ key, label, rasters: [{ uuid, label, detail, row }] }]
 */
export function groupMapRasters(rows, scope) {
  return GROUPS.map(({ level, label }) => ({
    key: level,
    label: label(scope),
    rasters: (rows || []).filter((row) => row.level === level).map((row) => ({
      uuid: row.uuid,
      label: rasterLabel(row),
      detail: [row.raster_type_text, dayLabel(row.at)].filter(Boolean).join(', '),
      row,
    })),
  })).filter((group) => group.rasters.length);
}

const LEVEL_RANK = { area: 0, session: 0, trench: 1, context: 2 };

/**
 * Drawing order for the rasters switched on, bottom first: the area under the
 * trench under the context; within a level, elevation models under images, so
 * a DEM never hides the orthophoto of the same ground; then older under newer.
 */
export function mapRasterOrder(rows) {
  const level = (row) => LEVEL_RANK[row.level] ?? 0;
  const kind = (row) => (rasterKind(row) === 'elevation' ? 0 : 1);
  const when = (row) => row.at ?? instant(row.created_at) ?? 0;
  return [...rows].sort((a, b) => level(a) - level(b) || kind(a) - kind(b) || when(a) - when(b));
}

/**
 * The raster scope for a New-record form's Location map (#111). The record
 * doesn't exist yet, so the map shows the rasters of what the form already
 * names: its parent context (a new ASU), else its trench and that trench's
 * area (a new context, bag or find), else its area (a new trench). null when
 * the form names none of them yet. `trenches` are the store's list_trenches
 * rows, which carry each trench's area.
 */
export function newRecordRasterScope(record, trenches = []) {
  if (record?.parent_context) return { context: record.parent_context };
  if (record?.trench) {
    const area = (trenches || []).find((t) => t.uuid === record.trench)?.area ?? null;
    return { trench: record.trench, area };
  }
  if (record?.area) return { area: record.area };
  return null;
}
