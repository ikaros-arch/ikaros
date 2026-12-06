import { describe, it, expect } from 'vitest';
import { OFFLINE_VIEWS, OFFLINE_VIEWS_BY_NAME, OFFLINE_VIEW_NAMES } from '../../src/offline/manifest';
import { SCOPE_MAP } from '../../src/services/scopeFilter';

/**
 * Phase I.3 mirrors every view whole and unscoped, so the per-view fetch
 * strategies this file used to assert (`scoped`, `trench`, `trenchArray`,
 * `parentIds`, `all`, their filter columns, their `sourceView` ordering) no
 * longer exist. What is left to guarantee is coverage and the pk map — the
 * pk being the part that two separate things now depend on: the offline
 * query engine's indexed single-row lookup, and whether
 * `api.offline_delta` can address the view by row at all.
 */
describe('OFFLINE_VIEWS', () => {
  it('mirrors every SCOPE_MAP view, so a scoped read always has rows to filter', () => {
    for (const view of Object.keys(SCOPE_MAP)) {
      expect(OFFLINE_VIEWS_BY_NAME[view]).toMatchObject({ view });
    }
  });

  it('mirrors the global lookups', () => {
    for (const view of ['list_terms', 'list_phases', 'list_relations', 'list_equipment', 'edit_actor']) {
      expect(OFFLINE_VIEWS_BY_NAME[view]).toMatchObject({ view });
    }
  });

  it('includes the views a real dev-build click-through surfaced (2026-10-02), which no global scope covers', () => {
    for (const view of ['list_relationships', 'list_vessels', 'list_vessel_objects', 'list_bags_lookup']) {
      expect(OFFLINE_VIEWS_BY_NAME[view]).toMatchObject({ view });
    }
  });

  it('includes the record (edit_*) views the record pages load through useDataLoader', () => {
    for (const view of ['edit_trench', 'edit_context_filldeposit', 'edit_context_cut', 'edit_bag',
      'edit_bag_pottery', 'edit_find', 'edit_vessel', 'edit_topo', 'edit_context_asu']) {
      expect(OFFLINE_VIEWS_BY_NAME[view]).toMatchObject({ view, pk: 'uuid' });
    }
  });

  it('includes every bag subtype record view, so no sample type opens blank offline', () => {
    for (const t of ['pottery', 'obsidian', 'bone_animal', 'bone_human', 'fish', 'shell', 'flotation',
      'seeds', 'charcoal', 'micromorphology', 'residue', 'radiocarbon', 'phytolith',
      'soil_chemistry', 'metal']) {
      expect(OFFLINE_VIEWS_BY_NAME[`edit_bag_${t}`]).toMatchObject({ view: `edit_bag_${t}` });
    }
  });

  it('includes the per-type object lists (Analysis tabs, sherd lists)', () => {
    for (const t of ['pottery', 'obsidian', 'shell', 'metal']) {
      expect(OFFLINE_VIEWS_BY_NAME[`list_object_${t}`]).toMatchObject({ pk: 'uuid' });
    }
  });

  it('includes every photo list a thumbnail can come from', () => {
    for (const t of ['bag', 'find', 'field', 'vessel']) {
      expect(OFFLINE_VIEWS_BY_NAME[`list_photo_${t}`]).toMatchObject({ view: `list_photo_${t}` });
    }
  });

  it('has no duplicate view names', () => {
    expect(new Set(OFFLINE_VIEW_NAMES).size).toBe(OFFLINE_VIEW_NAMES.length);
  });

  it('gives every view a pk', () => {
    for (const entry of OFFLINE_VIEWS) {
      expect(entry.pk, entry.view).toBeTruthy();
    }
  });

  it('keys lookup-style views (value/label, no uuid column) by value, not uuid (regression: PGRST42703 against real PostgREST, 2026-10-02)', () => {
    for (const view of ['list_context', 'list_context_asu', 'list_relations', 'list_finds_lookup',
      'list_equipment', 'list_bags_lookup']) {
      expect(OFFLINE_VIEWS_BY_NAME[view]).toMatchObject({ pk: 'value' });
    }
    expect(OFFLINE_VIEWS_BY_NAME.list_terms).toMatchObject({ pk: 'type' });
  });

  /**
   * These seven are exactly the views with no uuid-typed `uuid` column, which
   * is what `api.offline_delta` derives row-level capability from (verified
   * against the live catalog 2026-10-04). If a view is added here with a
   * non-uuid pk, it silently becomes whole-refetch-only — fine, but it should
   * be a deliberate choice, so pin the set.
   */
  it('pins the set of views that cannot be synced by row, matching what the server derives', () => {
    const nonUuidPk = OFFLINE_VIEWS.filter((v) => v.pk !== 'uuid').map((v) => v.view).sort();
    expect(nonUuidPk).toEqual([
      'list_bags_lookup', 'list_context', 'list_context_asu', 'list_equipment',
      'list_finds_lookup', 'list_relations', 'list_terms',
    ]);
  });

  it('carries no leftover scope-era fields', () => {
    for (const entry of OFFLINE_VIEWS) {
      expect(Object.keys(entry).sort(), entry.view).toEqual(['pk', 'view']);
    }
  });
});
