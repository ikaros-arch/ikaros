/**
 * geometrySource.js — #111, migration 076
 *
 * How a geometry's coordinates entered IKAROS, as a `geometry_source`
 * vocabulary term on prod.geometry. Pure functions: the editors tag every
 * vertex with the way it was added (`vertex.src`, a term text_value), and
 * the geometry's source is derived from its vertices when it is saved.
 *
 *   one source for every vertex  → that source
 *   more than one                → mixed
 *   any vertex of unknown origin → null: don't write the column
 *
 * "Unknown" is a vertex loaded from an existing geometry whose own source
 * was not recorded (or could not be read). Writing a source for it would be
 * a guess, so on an edit the column is left as it was.
 *
 * Code matches terms on `text_value`, never on the label (076's header).
 */

export const GEOMETRY_SOURCE = Object.freeze({
  GNSS: 'gnss',
  TYPED: 'typed',
  PASTED: 'pasted',
  DRAWN: 'drawn',
  IMPORTED: 'imported',
  MIXED: 'mixed',
});

/** The source text_value for a vertex list, or null when it can't be known. */
export function deriveGeometrySource(vertices) {
  if (!vertices?.length) return null;
  const sources = new Set();
  for (const v of vertices) {
    if (!v?.src) return null;
    sources.add(v.src);
  }
  return sources.size === 1 ? [...sources][0] : GEOMETRY_SOURCE.MIXED;
}

/** Give every vertex without a source the given one (no-op for null). */
export function tagUnknownVertices(vertices, src) {
  if (!src) return vertices;
  return vertices.map(v => (v.src ? v : { ...v, src }));
}

const sourceTerms = (terms) => terms?.geometry_source ?? [];

/** The term uuid for a source text_value, or null if the term isn't loaded. */
export function sourceTermUuid(terms, textValue) {
  if (!textValue) return null;
  return sourceTerms(terms).find(t => t.text_value === textValue)?.value ?? null;
}

/** The text_value for a source term uuid, or null. */
export function sourceTextValue(terms, uuid) {
  if (!uuid) return null;
  return sourceTerms(terms).find(t => t.value === uuid)?.text_value ?? null;
}

/** The label for a source text_value, falling back to the text_value. */
export function sourceLabel(terms, textValue) {
  if (!textValue) return null;
  return sourceTerms(terms).find(t => t.text_value === textValue)?.label ?? textValue;
}
