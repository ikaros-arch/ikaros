/**
 * #111 / migration 076: saveGeometry writes geometry_source only when it is
 * known, so an edit never overwrites a recorded source with NULL.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('services/query', () => ({ makeRequest: vi.fn(async () => []), LIVE_ONLY_HEADER: 'X-Live-Only' }));

import { makeRequest } from 'services/query';
import { saveGeometry } from 'components/sheets/excavation/map/geometryEditShared';

const base = {
  geometry_type: 'gt', parent_type: 'pt', parent: 'p', description: '', geom: 'SRID=32635;POINT Z (1 2 3)',
};

beforeEach(() => makeRequest.mockClear());

describe('saveGeometry geometry_source', () => {
  it('sends the source on insert and on update when known', async () => {
    await saveGeometry({ ...base, isEdit: false, uuid: 'new', geometry_source: 'u-typed' });
    await saveGeometry({ ...base, isEdit: true, uuid: 'old', geometry_source: 'u-gnss' });
    expect(makeRequest.mock.calls[0][0]).toBe('post');
    expect(makeRequest.mock.calls[0][2].geometry_source).toBe('u-typed');
    expect(makeRequest.mock.calls[1][0]).toBe('patch');
    expect(makeRequest.mock.calls[1][2].geometry_source).toBe('u-gnss');
  });

  it.each([null, undefined])('leaves the column out when the source is %s', async (src) => {
    await saveGeometry({ ...base, isEdit: true, uuid: 'old', geometry_source: src });
    expect(makeRequest.mock.calls[0][2]).not.toHaveProperty('geometry_source');
  });
});
