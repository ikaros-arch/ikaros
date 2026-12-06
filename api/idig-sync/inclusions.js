/**
 * inclusions.js
 *
 * JS port of `import_definitions.build_inclusions_expr`.
 *
 * Given the staging table's column set, return a single SQL expression
 * that produces the JSONB `inclusions` blob for `prod.context_filldeposit`.
 * Each sub-object (bone, tile, shell, ...) is conditionally added only if
 * the corresponding `incl*` column actually exists in the staging table.
 *
 * The output string is compared byte-for-byte against the legacy Python
 * builder in the Phase 0 golden-diff harness, so its shape is fixed:
 *   jsonb_strip_nulls(jsonb_build_object() || ...12 sub-blocks...)
 *
 * Whitespace and quoting are intentionally identical to the Python.
 */

'use strict';

function nullIf(col, importColumns) {
  return importColumns.has(col)
    ? `NULLIF(im.${col}, '')`
    : 'NULL';
}

function rawCol(col, importColumns) {
  return importColumns.has(col)
    ? `im.${col}`
    : 'NULL';
}

function buildInclusionsExpr(importColumns) {
  const cols = importColumns instanceof Set
    ? importColumns
    : new Set(importColumns || []);

  const bone_amount = nullIf('inclbone', cols);
  const bone_size   = rawCol('inclsizebone', cols);
  const bone_obj =
    ` || CASE WHEN ${bone_amount} IS NOT NULL OR ${bone_size} IS NOT NULL ` +
    `THEN jsonb_build_object('bone', jsonb_strip_nulls(jsonb_build_object(` +
    `'amount', ${bone_amount}, ` +
    `'size', (SELECT t.value::uuid FROM vocab.terms t WHERE t.label ILIKE ${bone_size} AND t.type = 'size_shell_bone' LIMIT 1)` +
    `))) ELSE '{}'::jsonb END`;

  const tile_amount = nullIf('incltile', cols);
  const tile_obj =
    ` || CASE WHEN ${tile_amount} IS NOT NULL ` +
    `THEN jsonb_build_object('tile', jsonb_strip_nulls(jsonb_build_object('amount', ${tile_amount}))) ELSE '{}'::jsonb END`;

  const other_amount = nullIf('inclother', cols);
  const other_def    = nullIf('inclotherdefine', cols);
  const other_obj =
    ` || CASE WHEN ${other_amount} IS NOT NULL OR ${other_def} IS NOT NULL ` +
    `THEN jsonb_build_object('other', jsonb_strip_nulls(jsonb_build_object('amount', ${other_amount}, 'definition', ${other_def}))) ELSE '{}'::jsonb END`;

  const shell_amount = nullIf('inclshell', cols);
  const shell_size   = rawCol('inclsizeshell', cols);
  const shell_obj =
    ` || CASE WHEN ${shell_amount} IS NOT NULL OR ${shell_size} IS NOT NULL ` +
    `THEN jsonb_build_object('shell', jsonb_strip_nulls(jsonb_build_object(` +
    `'amount', ${shell_amount}, ` +
    `'size', (SELECT t.value::uuid FROM vocab.terms t WHERE t.label ILIKE ${shell_size} AND t.type = 'size_shell_bone' LIMIT 1)` +
    `))) ELSE '{}'::jsonb END`;

  const carbon_amount = nullIf('inclcarboncharcoalash', cols);
  const carbon_size   = rawCol('inclsizecarboncharcoalash', cols);
  const carbon_obj =
    ` || CASE WHEN ${carbon_amount} IS NOT NULL OR ${carbon_size} IS NOT NULL ` +
    `THEN jsonb_build_object('carbon', jsonb_strip_nulls(jsonb_build_object(` +
    `'amount', ${carbon_amount}, ` +
    `'size', (SELECT t.value::uuid FROM vocab.terms t WHERE t.label ILIKE ${carbon_size} AND t.type = 'size_charcoal' LIMIT 1)` +
    `))) ELSE '{}'::jsonb END`;

  const ceramic_amount = nullIf('inclpotteryceramic', cols);
  const ceramic_size   = rawCol('inclsizeceramics', cols);
  const ceramic_obj =
    ` || CASE WHEN ${ceramic_amount} IS NOT NULL OR ${ceramic_size} IS NOT NULL ` +
    `THEN jsonb_build_object('ceramic', jsonb_strip_nulls(jsonb_build_object(` +
    `'amount', ${ceramic_amount}, ` +
    `'size', (SELECT CASE WHEN array_agg(t.value::uuid) = ARRAY[NULL::uuid] THEN NULL ELSE array_agg(t.value::uuid) END ` +
    `FROM unnest(string_to_array(${ceramic_size}, '; ')) AS lbl ` +
    `LEFT JOIN vocab.terms t ON t.label ILIKE lbl AND t.type = 'size_sherds')` +
    `))) ELSE '{}'::jsonb END`;

  const overall_amount   = nullIf('incloverall', cols);
  const overall_sorting  = rawCol('inclsorting', cols);
  const overall_obj =
    ` || CASE WHEN ${overall_amount} IS NOT NULL OR ${overall_sorting} IS NOT NULL ` +
    `THEN jsonb_build_object('overall', jsonb_strip_nulls(jsonb_build_object(` +
    `'amount', ${overall_amount}, ` +
    `'sorting', (SELECT t.value::uuid FROM vocab.terms t WHERE t.label ILIKE ${overall_sorting} AND t.type = 'inclusion_sorting' LIMIT 1)` +
    `))) ELSE '{}'::jsonb END`;

  const mudbrick_amount = nullIf('inclmudbrick', cols);
  const mudbrick_obj =
    ` || CASE WHEN ${mudbrick_amount} IS NOT NULL ` +
    `THEN jsonb_build_object('mudbrick', jsonb_strip_nulls(jsonb_build_object('amount', ${mudbrick_amount}))) ELSE '{}'::jsonb END`;

  const obsidian_amount = nullIf('inclobsidian', cols);
  const obsidian_obj =
    ` || CASE WHEN ${obsidian_amount} IS NOT NULL ` +
    `THEN jsonb_build_object('obsidian', jsonb_strip_nulls(jsonb_build_object('amount', ${obsidian_amount}))) ELSE '{}'::jsonb END`;

  const plaster_amount = nullIf('inclplastermortar', cols);
  const plastermortar_obj =
    ` || CASE WHEN ${plaster_amount} IS NOT NULL ` +
    `THEN jsonb_build_object('plastermortar', jsonb_strip_nulls(jsonb_build_object('amount', ${plaster_amount}))) ELSE '{}'::jsonb END`;

  const sb_amount = nullIf('inclstonebuilding', cols);
  const sb_size   = rawCol('inclsizestonebuilding', cols);
  const stone_building_obj =
    ` || CASE WHEN ${sb_amount} IS NOT NULL OR ${sb_size} IS NOT NULL ` +
    `THEN jsonb_build_object('stone_building', jsonb_strip_nulls(jsonb_build_object(` +
    `'amount', ${sb_amount}, ` +
    `'size', (SELECT CASE WHEN array_agg(t.value::uuid) = ARRAY[NULL::uuid] THEN NULL ELSE array_agg(t.value::uuid) END ` +
    `FROM unnest(string_to_array(${sb_size}, '; ')) AS lbl ` +
    `LEFT JOIN vocab.terms t ON t.label ILIKE lbl AND t.type = 'size_stone')` +
    `))) ELSE '{}'::jsonb END`;

  const su_amount = nullIf('inclstoneunworked', cols);
  const su_size   = rawCol('inclsizestoneunworked', cols);
  const stone_unworked_obj =
    ` || CASE WHEN ${su_amount} IS NOT NULL OR ${su_size} IS NOT NULL ` +
    `THEN jsonb_build_object('stone_unworked', jsonb_strip_nulls(jsonb_build_object(` +
    `'amount', ${su_amount}, ` +
    `'size', (SELECT CASE WHEN array_agg(t.value::uuid) = ARRAY[NULL::uuid] THEN NULL ELSE array_agg(t.value::uuid) END ` +
    `FROM unnest(string_to_array(${su_size}, '; ')) AS lbl ` +
    `LEFT JOIN vocab.terms t ON t.label ILIKE lbl AND t.type = 'size_stone')` +
    `))) ELSE '{}'::jsonb END`;

  return (
    'jsonb_strip_nulls(jsonb_build_object()' +
    bone_obj + tile_obj + other_obj + shell_obj +
    carbon_obj + ceramic_obj + overall_obj + mudbrick_obj +
    obsidian_obj + plastermortar_obj +
    stone_building_obj + stone_unworked_obj +
    ')'
  );
}

module.exports = { buildInclusionsExpr };
