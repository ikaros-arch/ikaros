/**
 * definitions.js
 *
 * JS port of `idig_to_postgres/import_definitions.py` upsert maps.
 *
 * Each entry of `UPSERT_SPECS` is consumed by `upsertRunner.runAll()`.
 * Static specs have shape:
 *   { name, target, where, upsertMap, inclusions? }
 * Dynamic specs (the sample case) carry a `dynamic` async function
 * that returns one or more concrete specs at run time.
 *
 * The `upsertMap` entries follow the same conventions as the legacy
 * Python tuples (see upsertRunner.normaliseEntry):
 *   [src, expr]
 *   [src, expr, join]
 *   [src, expr, conflict]              // 'preserve' | 'merge' | 'timestamp' | 'always'
 *   [src, expr, join, conflict]
 *
 * Long SQL fragments are JS template literals copied verbatim from the
 * Python source. Do not reformat without re-running the Phase 0
 * golden-diff harness.
 */

'use strict';

const { buildInclusionsExpr } = require('./inclusions');

// ---------------------------------------------------------------------------
// Reused fragments
// ---------------------------------------------------------------------------

const EXC_PERIOD_EXPR = `
            CASE
                WHEN im.dateearliestiso8601 IS NOT NULL AND im.datelatestiso8601 IS NOT NULL THEN
                    daterange(im.dateearliestiso8601::date, im.datelatestiso8601::date, '[]')
                WHEN im.dateearliestiso8601 IS NOT NULL AND im.datelatestiso8601 IS NULL THEN
                    daterange(im.dateearliestiso8601::date, NULL, '[)')
                ELSE NULL
            END
        `;

const SOILCHEM_EXPR = `
            CASE
                WHEN im.soilchemistry ILIKE 'yes' THEN TRUE
                WHEN im.soilchemistry ILIKE 'no' THEN FALSE
                ELSE NULL
            END
        `;

// Strip non-numeric chars (preserving '.' and '-' via the negated class)
// from a free-text dimension cell. Mirrors the regex used throughout
// import_definitions.py.
function num(col) {
  return `NULLIF(regexp_replace(replace(im.${col}, ',', '.'), '[^0-9\\.]', '', 'g'), '')::numeric`;
}

// ---------------------------------------------------------------------------
// Snapshot strategy metadata.
//
// Each entry maps a *staging column name* (the value in upsertMap[col][0])
// to the iDig CamelCase key used inside audit.idig_survey_state.last_survey.
// snapshotStrategy.js consumes this to:
//   - detect (uuid, field) pairs where iDig and IKAROS both changed since
//     the last sync (logged to audit.idig_field_conflict, IKAROS keeps win),
//   - pre-mask the staging column to NULL when iDig did *not* change OR no
//     snapshot exists OR a conflict was just logged. After masking, the
//     'snapshot' strategy in upsertRunner (`COALESCE(EXCLUDED, target)`)
//     applies the iDig change cleanly or keeps prod untouched.
//
// Only fields with cheap text<->text comparisons live here in v1. Status
// (prod stores a uuid, snapshot stores the iDig label) and geom (geometry
// vs CoverageXYZ string) need vocab/PostGIS dereferences and will be added
// once the description path is proven in the field.
// ---------------------------------------------------------------------------
const SNAPSHOT_FIELDS = Object.freeze({
  description: { idigKey: 'Description' },
});

// ---------------------------------------------------------------------------
const COMMON_CONTEXT_HEAD = {
  uuid:        ['identifieruuid', 'im.identifieruuid::uuid'],
  trench:      ['source', 'tr.uuid', 'LEFT JOIN prod.trench tr ON tr.title ILIKE im.source', 'preserve'],
  identifier:  ['identifier', 'im.identifier::integer'],
  title:       ['title', 'im.title'],
  description: ['description', 'im.description', 'snapshot'],
  truncation:  ['truncation', 'im.truncation'],
  status:      ['rightsstatus', 'st.value', "LEFT JOIN vocab.terms st ON st.label ILIKE im.rightsstatus AND st.type ILIKE 'context_status'"],
  created_by:  ['creator', 'ac.uuid', "LEFT JOIN prod.actor ac ON ac.initials ILIKE split_part(im.creator, ' ', 1)"],
  created_at:  ['dateearliestiso8601', 'im.dateearliestiso8601'],
  updated_at:  ['datemodified', 'im.datemodified', 'timestamp'],
  excavation_period: ['dateearliestiso8601', EXC_PERIOD_EXPR],
  geom:        ['geom', 'im.geom'],
};

// ---------------------------------------------------------------------------
// Static specs
// ---------------------------------------------------------------------------

const contextSpec = (importColumnsForInclusions) => ({
  name:   'context',
  target: 'prod.context_filldeposit',
  where:  "WHERE im.type ilike 'Context'",
  upsertMap: {
    uuid:         ['identifieruuid', 'im.identifieruuid::uuid'],
    context_type: ['sub-type', 'ct.value', 'LEFT JOIN vocab.terms ct ON ct.label ILIKE im."sub-type"', 'preserve'],
    trench:       ['source', 'tr.uuid', 'LEFT JOIN prod.trench tr ON tr.title ILIKE im.source', 'preserve'],
    identifier:   ['identifier', 'im.identifier::integer'],
    title:        ['title', 'im.title'],
    description:  ['description', 'im.description', 'snapshot'],
    truncation:   ['truncation', 'im.truncation'],
    status:       ['rightsstatus', 'st.value', "LEFT JOIN vocab.terms st ON st.label ILIKE im.rightsstatus AND st.type ILIKE 'context_status'"],
    created_by:   ['creator', 'ac.uuid', "LEFT JOIN prod.actor ac ON ac.initials ILIKE split_part(im.creator, ' ', 1)"],
    excavation_method: ['methodconditions', `
            (
                SELECT array_agg(t.value::uuid)
                FROM unnest(string_to_array(im.methodconditions, '; ')) AS mc
                JOIN vocab.terms t ON t.label ILIKE mc AND t.type = 'excavation_method'
            )
        `],
    created_at:        ['dateearliestiso8601', 'im.dateearliestiso8601'],
    excavation_period: ['dateearliestiso8601', EXC_PERIOD_EXPR],
    soilchem:          ['soilchemistry', SOILCHEM_EXPR],
    description_slope_open:  ['slopedescopen', 'im.slopedescopen'],
    description_slope_close: ['slopedescclose', 'im.slopedescclose'],
    colour_hue:      ['colourhue', 'ch.value', "LEFT JOIN vocab.terms ch ON ch.label ILIKE im.colourhue AND ch.type ILIKE 'colour_hue'"],
    colour_main:     ['colourmain', 'cm.value', "LEFT JOIN vocab.terms cm ON cm.label ILIKE im.colourmain AND cm.type ILIKE 'colour_main'"],
    colour_modifier: ['colourmodifier', 'cmr.value', "LEFT JOIN vocab.terms cmr ON cmr.label ILIKE im.colourmodifier AND cmr.type ILIKE 'colour_modifier'"],
    soil_mixed: ['compositionmixed', `
            CASE
                WHEN im.compositionmixed ILIKE 'yes' THEN TRUE
                WHEN im.compositionmixed ILIKE 'no' THEN FALSE
                ELSE NULL
            END
        `],
    context_contamination: ['contamination', 'im.contamination'],
    context_boundaries:    ['contextboundaries', 'im.contextboundaries'],
    updated_at:            ['datemodified', 'im.datemodified', 'timestamp'],
    micromorphology:       ['micromorphology', 'im.micromorphology'],
    context_shape:         ['shapeplan', 'shp.value', "LEFT JOIN vocab.terms shp ON shp.label ILIKE im.shapeplan AND shp.type ILIKE 'context_shape'"],
    soil_compaction:       ['soilcompaction', 'sc.value', "LEFT JOIN vocab.terms sc ON sc.label ILIKE im.soilcompaction AND sc.type ILIKE 'soil_compaction'"],
    soil_composition:      ['soilcomposition', 'scp.value', "LEFT JOIN vocab.terms scp ON scp.label ILIKE im.soilcomposition AND scp.type ILIKE 'soil_composition'"],
    geom: ['geom', 'im.geom'],
  },
  inclusions: buildInclusionsExpr(importColumnsForInclusions),
});

const interfaceSpec = {
  name:   'interface',
  target: 'prod.context_cut',
  where:  "WHERE im.type ilike 'Interface'",
  upsertMap: {
    ...COMMON_CONTEXT_HEAD,
    context_shape:           ['shapeplan', 'shp.value', "LEFT JOIN vocab.terms shp ON shp.label ILIKE im.shapeplan AND shp.type ILIKE 'context_shape'"],
    description_slope_top:   ['shapebreakslopetop', 'dst.value', "LEFT JOIN vocab.terms dst ON dst.label ILIKE im.shapebreakslopetop AND dst.type ILIKE 'description_slope_top_base'"],
    description_slope_side:  ['shapesideslope', 'dss.value', "LEFT JOIN vocab.terms dss ON dss.label ILIKE im.shapesideslope AND dss.type ILIKE 'description_slope_side'"],
    description_slope_base:  ['shapeslopebase', 'dsc.value', "LEFT JOIN vocab.terms dsc ON dsc.label ILIKE im.shapeslopebase AND dsc.type ILIKE 'description_slope_top_base'"],
    description_cut_base:    ['shapebasecut', 'dcb.value', "LEFT JOIN vocab.terms dcb ON dcb.label ILIKE im.shapebasecut AND dcb.type ILIKE 'description_cut_base'"],
  },
};

const eventSpec = {
  name:   'event',
  target: 'prod.context_surface',
  where:  "WHERE im.type ilike 'Event'",
  upsertMap: {
    ...COMMON_CONTEXT_HEAD,
    soilchem:         ['soilchemistry', SOILCHEM_EXPR],
    context_shape:    ['shapeplan', 'shp.value', "LEFT JOIN vocab.terms shp ON shp.label ILIKE im.shapeplan AND shp.type ILIKE 'context_shape'"],
    surface_flatness: ['surfaceflatness', 'sf.value', "LEFT JOIN vocab.terms sf ON sf.label ILIKE im.surfaceflatness AND sf.type ILIKE 'surface_flatness'"],
    surface_damage:   ['surfacedamage', 'im.surfacedamage'],
  },
};

const featureSpec = {
  name:   'feature',
  target: 'prod.context_structure',
  where:  "WHERE im.type ilike 'Feature'",
  upsertMap: {
    ...COMMON_CONTEXT_HEAD,
    soilchem:         ['soilchemistry', SOILCHEM_EXPR],
    structure_type:   ['sub-type', 'ct.value', `LEFT JOIN vocab.terms ct ON ct.label ILIKE im."sub-type" AND ct.type ILIKE 'structure_type'`],
    structure_length: ['maxlength', num('maxlength')],
    structure_width:  ['maxwidth',  num('maxwidth')],
    structure_height: ['maxheight', num('maxheight')],
    materials_schistmarble: ['materialschistosemarble', num('materialschistosemarble')],
    materials_aeolianite:   ['materialaeolianite',      num('materialaeolianite')],
    materials_localother:   ['materiallocalother',      num('materiallocalother')],
    materials_working:   ['working', 'im.working'],
    materials_stonesize: ['materialstonesizes', 'im.materialstonesizes'],
    materials_bonding:   ['bondingmaterial', 'im.bondingmaterial'],
    masonry_style_major: ['masonrystylemajor', `
            (
                SELECT array_agg(t.value::uuid)
                FROM unnest(string_to_array(im.masonrystylemajor, '; ')) AS msm
                JOIN vocab.terms t ON t.label ILIKE msm AND t.type = 'masonry_style'
            )
        `],
    masonry_style_minor: ['masonrystyleminor', `
            (
                SELECT array_agg(t.value::uuid)
                FROM unnest(string_to_array(im.masonrystyleminor, '; ')) AS msm
                JOIN vocab.terms t ON t.label ILIKE msm AND t.type = 'masonry_style'
            )
        `],
    exposure_extent: ['exposureextent', 'im.exposureextent'],
  },
};

const sectionSpec = {
  name:   'section',
  target: 'prod.context_section',
  where:  "WHERE im.type ilike 'Section'",
  upsertMap: {
    ...COMMON_CONTEXT_HEAD,
    context_shape: ['shapeplan', 'shp.value', "LEFT JOIN vocab.terms shp ON shp.label ILIKE im.shapeplan AND shp.type ILIKE 'context_shape'"],
  },
};

const partitionSpec = {
  name:   'partition',
  target: 'prod.context_asu',
  where:  "WHERE im.type ilike 'Partition'",
  upsertMap: {
    uuid: ['identifieruuid', 'im.identifieruuid::uuid'],
    identifier: ['identifier', `
            CASE
                WHEN im.identifier LIKE '%*%' THEN split_part(im.identifier, '*', 2)
                ELSE im.identifier
            END
        `],
    parent_filldeposit: ['parent_filldeposit', 'im.parent_filldeposit'],
    parent_surface:     ['parent_surface',     'im.parent_surface'],
    parent_section:     ['parent_section',     'im.parent_section'],
    title:      ['title', 'im.title'],
    comment:    ['description', 'im.description', 'snapshot'],
    status:     ['rightsstatus', 'st.value', "LEFT JOIN vocab.terms st ON st.label ILIKE im.rightsstatus AND st.type ILIKE 'context_status'"],
    created_by: ['creator', 'ac.uuid', "LEFT JOIN prod.actor ac ON ac.initials ILIKE split_part(im.creator, ' ', 1)"],
    created_at: ['dateearliestiso8601', 'im.dateearliestiso8601'],
    updated_at: ['datemodified', 'im.datemodified', 'timestamp'],
    geom:       ['geom', 'im.geom'],
  },
};

const artifactSpec = {
  name:   'artifact',
  target: 'prod.artefact',
  where:  "WHERE im.type ilike 'Artifact'",
  upsertMap: {
    uuid:        ['identifieruuid', 'im.identifieruuid::uuid'],
    identifier:  ['identifier', 'im.identifier'],
    asu:         ['parent', 'im.parent'],
    trench:      ['source', 'tr.uuid', 'LEFT JOIN prod.trench tr ON tr.title ILIKE im.source', 'preserve'],
    artefact_category: ['title', 'cat.value', "LEFT JOIN vocab.terms cat ON cat.label ILIKE im.title AND cat.type ILIKE 'artefact_category'"],
    description: ['description', 'im.description', 'snapshot'],
    status:      ['rightsstatus', 'st.value', "LEFT JOIN vocab.terms st ON st.label ILIKE im.rightsstatus AND st.type ILIKE 'find_status'"],
    created_by:  ['creator', 'ac.uuid', "LEFT JOIN prod.actor ac ON ac.initials ILIKE split_part(im.creator, ' ', 1)"],
    date_collected: ['dateearliestiso8601', 'im.dateearliestiso8601'],
    updated_at:     ['datemodified', 'im.datemodified', 'timestamp'],
    // NOTE: legacy migrate.py leaves geom commented out for artefacts because
    // the source data mixes POINTZ / MULTIPOINTZ / MULTILINESTRINGZ into the
    // same column. Plan v2 flags this for a v1+1 fix.
    artefact_length:    ['length',     num('maxlength')],
    artefact_width:     ['width',      num('maxwidth')],
    artefact_height:    ['height',     num('maxheight')],
    artefact_weight:    ['weight',     num('weight')],
    artefact_thickness: ['thickness',  num('thickness')],
    artefact_diameter:  ['diameter',   num('diameter')],
    artefact_diameter_est:  ['estimateddiameter', num('estimateddiameter')],
    artefact_dimension_max: ['maximumdimension',  num('maximumdimension')],
  },
};

const osteologySpec = {
  name:   'osteology',
  target: 'prod.sample_bone_human',
  where:  "WHERE im.subtype ilike 'HumanBone'",
  upsertMap: {
    uuid:        ['identifieruuid', 'im.identifieruuid::uuid'],
    identifier:  ['identifier', 'im.identifier'],
    asu:         ['parent', 'im.parent'],
    trench:      ['source', 'tr.uuid', 'LEFT JOIN prod.trench tr ON tr.title ILIKE im.source', 'preserve'],
    bag_origin:  ['origin', 'bo.value', "LEFT JOIN vocab.terms bo ON bo.label ILIKE im.origin AND bo.type ILIKE 'bag_origin'"],
    // TODO: prod.sample_bone_human has no bone_name column. Bone identification
    // probably belongs on prod.object_bone_human (per-object analysis table).
    // For now drop it from the sample upsert so the bag row can be inserted.
    // bone_name: ['title', 'bn.value', "LEFT JOIN vocab.terms bn ON bn.label ILIKE im.title AND bn.type ILIKE 'bone_name'"],
    description: ['description', 'im.description', 'snapshot'],
    status:      ['rightsstatus', 'st.value', "LEFT JOIN vocab.terms st ON st.label ILIKE im.rightsstatus AND st.type ILIKE 'find_status'"],
    created_by:  ['creator', 'ac.uuid', "LEFT JOIN prod.actor ac ON ac.initials ILIKE split_part(im.creator, ' ', 1)"],
    date_collected: ['dateearliestiso8601', 'im.dateearliestiso8601'],
    updated_at:     ['datemodified', 'im.datemodified', 'timestamp'],
    geom:           ['geom', 'im.geom'],
  },
};

// ---------------------------------------------------------------------------
// Osteology object: derived companion of `osteologySpec`.
//
// For every HumanBone survey we also create one row in
// `prod.object_bone_human`, parented to the `sample_bone_human` row
// just produced by `osteologySpec`. The two tables capture different
// aspects of the same physical find: the sample row is the bag, the
// object row is the analytical record (bone_name, body_side, ...).
//
// `prod.object_bone_human` has no natural unique key on `parent`, so
// for ON CONFLICT (uuid) idempotency we synthesise a deterministic
// uuid from the sample uuid:
//
//     md5('object_bone_human:'||identifieruuid)::uuid
//
// Postgres accepts a 32-hex-char string as a uuid literal, so no
// extension is required. Re-syncs upsert the same row.
//
// Only `bone_name` is mapped from iDig today (Title → vocab.terms).
// Add further analytical columns here as we discover their iDig
// source field names.
// ---------------------------------------------------------------------------

const osteologyObjectSpec = {
  name:   'osteology_object',
  target: 'prod.object_bone_human',
  where:  "WHERE im.subtype ilike 'HumanBone'",
  upsertMap: {
    uuid:        ['identifieruuid', "(md5('object_bone_human:'||im.identifieruuid)::uuid)"],
    parent:      ['identifieruuid', 'im.identifieruuid::uuid'],
    bone_name:   ['title', 'bn.value', "LEFT JOIN vocab.terms bn ON bn.label ILIKE im.title AND bn.type ILIKE 'bone_name'"],
    description: ['description', 'im.description', 'snapshot'],
    analysed_by: ['creator', 'ac.uuid', "LEFT JOIN prod.actor ac ON ac.initials ILIKE split_part(im.creator, ' ', 1)"],
    updated_at:  ['datemodified', 'im.datemodified', 'timestamp'],
  },
};

const imageSpec = {
  name:   'image',
  target: 'prod.photo_field',
  where:  "WHERE im.type ilike 'Image'",
  upsertMap: {
    uuid:           ['identifieruuid', 'im.identifieruuid::uuid'],
    filename:       ['formatimage', 'im.formatimage'],
    identifier:     ['identifier', 'im.identifier'],
    title:          ['title', 'im.title'],
    parent_context: ['parent_context', 'im.parent_context'],
    parent_asu:     ['parent_asu', 'im.parent_asu'],
    parent_find:    ['parent_find', 'im.parent_find'],
    created_at:     ['dateearliestiso8601', 'im.dateearliestiso8601'],
    updated_at:     ['datemodified', 'im.datemodified', 'timestamp'],
    geom:           ['geom', 'im.geom'],
  },
};

// ---------------------------------------------------------------------------
// Sample (dynamic): one upsert per distinct title, routed via SAMPLE_TABLE_MAP.
// ---------------------------------------------------------------------------

const SAMPLE_TABLE_MAP = Object.freeze({
  'bone':            'prod.sample_bone_animal',
  'fish':            'prod.sample_fish',
  'charcoal':        'prod.sample_charcoal',
  'shell':           'prod.sample_shell',
  'pottery':         'prod.bag_pottery',
  'obsidian':        'prod.bag_obsidian',
  'metal':           'prod.sample_metal',
  'flotation':       'prod.sample_flotation',
  'seeds':           'prod.sample_seeds',
  'micromorphology': 'prod.sample_micromorphology',
  'residue':         'prod.sample_residue',
  'radiocarbon':     'prod.sample_radiocarbon',
  'phytolith':       'prod.sample_phytolith',
  'soil chemistry':  'prod.sample_soilchemistry',
  'other':           'prod.bag_other',
});
// Sentinel: any sample whose Title does not map to a specialist table
// lands here. We do NOT actually want to write to prod.bag_parent (the
// abstract inheritance parent has no analytical fields), so sampleSpec
// below detects unmapped titles up-front and throws an actionable
// error instead of dispatching to this fallback. Kept exported for
// backwards compatibility with golden-diff tests that import it.
const SAMPLE_DEFAULT_TABLE = 'prod.bag_parent';

function sampleTableFor(title) {
  return SAMPLE_TABLE_MAP[String(title).trim().toLowerCase()] || SAMPLE_DEFAULT_TABLE;
}

function isMappedSampleTitle(title) {
  return Object.prototype.hasOwnProperty.call(
    SAMPLE_TABLE_MAP, String(title || '').trim().toLowerCase()
  );
}

const SAMPLE_UPSERT_MAP = {
  uuid:        ['identifieruuid', 'im.identifieruuid::uuid'],
  identifier:  ['identifier', 'im.identifier'],
  asu:         ['parent', 'im.parent'],
  trench:      ['source', 'tr.uuid', 'LEFT JOIN prod.trench tr ON tr.title ILIKE im.source', 'preserve'],
  bag_origin:  ['origin', 'bo.value', "LEFT JOIN vocab.terms bo ON bo.label ILIKE im.origin AND bo.type ILIKE 'bag_origin'"],
  description: ['description', 'im.description', 'snapshot'],
  status:      ['rightsstatus', 'st.value', "LEFT JOIN vocab.terms st ON st.label ILIKE im.rightsstatus AND st.type ILIKE 'find_status'"],
  created_by:  ['creator', 'ac.uuid', "LEFT JOIN prod.actor ac ON ac.initials ILIKE split_part(im.creator, ' ', 1)"],
  date_collected: ['dateearliestiso8601', 'im.dateearliestiso8601'],
  updated_at:     ['datemodified', 'im.datemodified', 'timestamp'],
  geom:           ['geom', 'im.geom'],
};

const sampleSpec = {
  name: 'sample',
  dynamic: async (client, ctx) => {
    const { rows } = await client.query(
      `SELECT DISTINCT title FROM ${ctx.importTable}
        WHERE subtype ILIKE 'SampleOrBag' AND title IS NOT NULL`
    );
    const titles = rows.map(r => r.title).filter(t => t);

    // Reject unmapped titles up front. Letting them fall through to
    // SAMPLE_DEFAULT_TABLE (= prod.bag_parent) would either write into
    // the abstract inheritance parent (which has no analytical columns)
    // or, with current grants, fail mid-transaction with the unhelpful
    // `permission denied for table bag_parent`. Failing here lets the
    // error sink record a clear hint pointing the user back to the iDig
    // bag-category field, which is the actual fix.
    const unmapped = titles.filter(t => !isMappedSampleTitle(t));
    if (unmapped.length > 0) {
      const allowed = Object.keys(SAMPLE_TABLE_MAP).sort().join(', ');
      throw new Error(
        `Unknown sample/bag Title(s)/Category: ${unmapped.map(t => `'${t}'`).join(', ')}. `
        + `Each sample must carry a category that names its specialist category. `
        + `Fix the offending records in iDig (set category to one of: ${allowed}) `
        + `and re-sync. The bridge refuses to write into the abstract `
        + `prod.bag_parent table.`
      );
    }

    return titles.map(title => {
      const escaped = String(title).replace(/'/g, "''");
      return {
        name:   `sample:${title}`,
        label:  sampleTableFor(title) + ` (${title})`,
        target: sampleTableFor(title),
        where:  `WHERE im.subtype ilike 'SampleOrBag' AND im.title = '${escaped}'`,
        upsertMap: SAMPLE_UPSERT_MAP,
      };
    });
  },
};

// ---------------------------------------------------------------------------
// Public: build the spec list for one trench.
// ---------------------------------------------------------------------------

/**
 * `importColumns` is needed up-front only by `contextSpec` because its
 * inclusions JSONB blob has dozens of conditional sub-expressions whose
 * presence depends on which `incl*` columns survived the COPY.
 *
 * @param {Set<string>} importColumns
 * @returns {Array<object>}
 */
function getUpsertSpecs(importColumns) {
  return [
    contextSpec(importColumns),
    interfaceSpec,
    eventSpec,
    featureSpec,
    sectionSpec,
    partitionSpec,
    artifactSpec,
    sampleSpec,
    osteologySpec,
    osteologyObjectSpec,
    imageSpec,
  ];
}

module.exports = {
  getUpsertSpecs,
  SAMPLE_TABLE_MAP,
  SAMPLE_DEFAULT_TABLE,
  sampleTableFor,
  isMappedSampleTitle,
  SNAPSHOT_FIELDS,
  // exported for tests / golden-diff
  _specs: {
    contextSpec, interfaceSpec, eventSpec, featureSpec,
    sectionSpec, partitionSpec, artifactSpec, sampleSpec,
    osteologySpec, osteologyObjectSpec, imageSpec,
  },
};
