/**
 * #84: reading and storing a raster's crop outline. The requests are the
 * contract with migration 075, so they are spelled out here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = { env: { domainName: 'host' }, activeActor: null };
vi.mock('@/stores/store', () => ({ useStore: { getState: () => state } }));
vi.mock('services/keycloak', () => ({ default: { updateToken: vi.fn(), token: 'tok' } }));
vi.mock('services/query', () => ({ makeRequest: vi.fn(), LIVE_ONLY_HEADER: 'X-Live-Only' }));

import { makeRequest } from 'services/query';
import { fetchRasterClip, saveRasterClip } from '../../src/services/rasterUpload';

const UUID = '2dcc387a-8869-4c8c-bcbf-e83e4dbf7b3e';
const LIVE = { 'X-Live-Only': '1', 'X-Skip-Scope': '1' };

beforeEach(() => { makeRequest.mockReset(); state.activeActor = null; });

describe('fetchRasterClip', () => {
  it('reads only the outline, from the edit view, live', async () => {
    const clip = { type: 'MultiPolygon', coordinates: [] };
    makeRequest.mockResolvedValue([{ clip }]);
    expect(await fetchRasterClip(UUID)).toEqual({ available: true, clip });
    expect(makeRequest).toHaveBeenCalledWith('get', `edit_raster?uuid=eq.${UUID}&select=clip`, {}, LIVE);
  });

  it('is available with no outline for an uncropped raster', async () => {
    makeRequest.mockResolvedValue([{ clip: null }]);
    expect(await fetchRasterClip(UUID)).toEqual({ available: true, clip: null });
  });

  it('is unavailable, not an error, where the column cannot be read', async () => {
    makeRequest.mockRejectedValue(new Error('column edit_raster.clip does not exist'));
    expect(await fetchRasterClip(UUID)).toEqual({ available: false, clip: null });
    makeRequest.mockResolvedValue(undefined);
    expect(await fetchRasterClip(UUID)).toEqual({ available: false, clip: null });
  });
});

describe('saveRasterClip', () => {
  it('writes only the outline: the status is the database\'s to change', async () => {
    makeRequest.mockResolvedValue(null);
    await saveRasterClip(UUID, 'SRID=32635;MULTIPOLYGON(((0 0,1 0,1 1,0 0)))');
    expect(makeRequest).toHaveBeenCalledWith(
      'patch', `edit_raster?uuid=eq.${UUID}`, { clip: 'SRID=32635;MULTIPOLYGON(((0 0,1 0,1 1,0 0)))' },
      { Prefer: 'return=minimal', ...LIVE });
  });

  it('removes the crop with an explicit null, and records who did it', async () => {
    state.activeActor = { uuid: 'actor-1' };
    makeRequest.mockResolvedValue(null);
    await saveRasterClip(UUID, null);
    expect(makeRequest.mock.calls[0][2]).toEqual({ clip: null, updated_by: 'actor-1' });
  });

  it('lets a refusal through to the caller', async () => {
    makeRequest.mockRejectedValue(new Error('permission denied'));
    await expect(saveRasterClip(UUID, null)).rejects.toThrow('permission denied');
  });
});
