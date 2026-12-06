import { describe, it, expect, beforeEach } from 'vitest';
import { recordQuery, getRecorderSummary, clearRecorderSummary } from '../../src/offline/devRecorder';

describe('recordQuery', () => {
  beforeEach(() => clearRecorderSummary());

  it('records the distinct operators seen per view', () => {
    recordQuery('list_bags?trench=eq.x');
    recordQuery('list_bags?bag_category=ilike.*pot*');
    recordQuery('list_bags?trench=eq.y'); // same operator again, should not duplicate
    expect(getRecorderSummary().list_bags.operators).toEqual(['eq', 'ilike']);
  });

  it('records unsupported syntax against the view instead of throwing', () => {
    recordQuery('list_bags?identifier=fts.something');
    const summary = getRecorderSummary();
    expect(summary.list_bags.unsupported.length).toBe(1);
    expect(summary.list_bags.unsupported[0]).toMatch(/fts/);
  });

  it('clearRecorderSummary resets state', () => {
    recordQuery('list_bags?trench=eq.x');
    clearRecorderSummary();
    expect(getRecorderSummary()).toEqual({});
  });
});
