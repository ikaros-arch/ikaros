/**
 * ASU 1 is made by the app since migration 068 dropped the database trigger.
 */
import { describe, it, expect, vi } from 'vitest';
import { initialAsuFor, createInitialAsu, INITIAL_ASU_PARENT, inheritedAsuType } from '../../src/helpers/initialAsu';
import { contextTypeHasAsus } from '../../src/helpers/asuParent';

describe('initialAsuFor', () => {
  it.each(Object.entries(INITIAL_ASU_PARENT))('%s -> ASU 1 under %s', (view, column) => {
    const asu = initialAsuFor(view, { uuid: 'c1', created_by: 'me', updated_by: 'me' });
    expect(asu).toMatchObject({ [column]: 'c1', identifier: '1', created_by: 'me', updated_by: 'me' });
    expect(asu.uuid).toMatch(/^[0-9a-f-]{36}$/);
  });

  // The trigger only ever covered these three; cuts and structures have no ASUs.
  it.each(['edit_context_cut', 'edit_context_structure', 'edit_bag_pottery'])('%s -> none', (view) => {
    expect(initialAsuFor(view, { uuid: 'c1' })).toBeNull();
  });

  it('needs the context uuid', () => {
    expect(initialAsuFor('edit_context_filldeposit', {})).toBeNull();
  });
});

describe('createInitialAsu', () => {
  it('posts ASU 1 and returns the created row', async () => {
    const request = vi.fn(async (_m, _t, body) => [{ ...body, title: null }]);
    const row = await createInitialAsu(request, 'edit_context_surface', { uuid: 'c1' });
    expect(request).toHaveBeenCalledWith(
      'POST', 'edit_context_asu', expect.objectContaining({ parent_surface: 'c1', identifier: '1' }),
      { Prefer: 'return=representation' },
    );
    expect(row).toMatchObject({ parent_surface: 'c1', title: null });
  });

  it('does nothing for a type without ASU 1', async () => {
    const request = vi.fn();
    expect(await createInitialAsu(request, 'edit_context_cut', { uuid: 'c1' })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  // The caller reports it; the context itself already exists.
  it('lets a failed request throw', async () => {
    await expect(createInitialAsu(async () => { throw new Error('409'); }, 'edit_context_filldeposit', { uuid: 'c1' }))
      .rejects.toThrow('409');
  });
});

describe('contextTypeHasAsus', () => {
  const terms = [
    { value: 'f', text_value: 'filldeposit' }, { value: 'g', text_value: 'gravefill' },
    { value: 's', text_value: 'surface' }, { value: 'x', text_value: 'section' },
    { value: 'c', text_value: 'cut' }, { value: 't', text_value: 'structure' },
  ];
  it('fill/deposit (and grave fill), surface and section have ASUs', () => {
    for (const v of ['f', 'g', 's', 'x']) expect(contextTypeHasAsus(v, terms)).toBe(true);
  });
  // edit_context_asu has no parent column for these.
  it('cut and structure do not', () => {
    expect(contextTypeHasAsus('c', terms)).toBe(false);
    expect(contextTypeHasAsus('t', terms)).toBe(false);
  });
});

describe('ASU 1 is of type Inherited', () => {
  const asuTypes = [
    { value: 'h', label: 'Horizontal' }, { value: 'v', label: 'Vertical' }, { value: 'inh', label: 'Inherited' },
  ];
  // Found by label: term uuids differ between deployments, and these have no text_value.
  it('finds the term by its label', () => {
    expect(inheritedAsuType(asuTypes)).toBe('inh');
    expect(inheritedAsuType([])).toBeNull();
    expect(inheritedAsuType(undefined)).toBeNull();
  });

  it('createInitialAsu sets it', async () => {
    const request = vi.fn(async (_m, _t, body) => [body]);
    const row = await createInitialAsu(request, 'edit_context_filldeposit', { uuid: 'c1' }, { asuTypeTerms: asuTypes });
    expect(row).toMatchObject({ parent_filldeposit: 'c1', identifier: '1', type: 'inh' });
  });

  it('without the terms, ASU 1 is still made, untyped', async () => {
    const row = await createInitialAsu(async (_m, _t, body) => [body], 'edit_context_surface', { uuid: 'c1' });
    expect(row.type).toBeNull();
  });
});
