/**
 * Phase I.2 (WP6 device test, 2026-10-11): online, a record that exists only
 * on the device — queued, or refused by the server — must still be readable,
 * or it cannot be opened to fix it.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { addPending, setPending, queryRefersToPending, hasPending } from '../../src/offline/pendingIndex';

const U = '43091b6c-f789-42c6-914b-0726c030f072';
const OTHER = 'f35bf8dd-1a06-4926-86fc-2b7914d6ceb1';

describe('queryRefersToPending', () => {
  beforeEach(() => setPending([]));

  it('nothing pending: never', () => {
    expect(hasPending()).toBe(false);
    expect(queryRefersToPending(`edit_find?uuid=eq.${U}`)).toBe(false);
  });

  it('the record itself, or as a parent, in any filter', () => {
    addPending(U);
    expect(queryRefersToPending(`edit_context_filldeposit?uuid=eq.${U}`)).toBe(true);
    expect(queryRefersToPending(`list_context_parent?uuid=eq.${U}&select=context_type`)).toBe(true);
    expect(queryRefersToPending(`edit_context_asu?parent_filldeposit=eq.${U}`)).toBe(true);
    expect(queryRefersToPending(`list_bags?trench=in.(${OTHER},${U.toUpperCase()})`)).toBe(true);
  });

  it('other records go to the server as before', () => {
    addPending(U);
    expect(queryRefersToPending(`list_bags?trench=eq.${OTHER}`)).toBe(false);
    expect(queryRefersToPending('list_terms')).toBe(false);
    // The view name is not a filter.
    expect(queryRefersToPending(`${U}`)).toBe(false);
  });

  it('setPending replaces the set (a record sent drops out)', () => {
    addPending(U);
    setPending([OTHER]);
    expect(queryRefersToPending(`edit_find?uuid=eq.${U}`)).toBe(false);
    expect(queryRefersToPending(`edit_find?uuid=eq.${OTHER}`)).toBe(true);
  });
});
