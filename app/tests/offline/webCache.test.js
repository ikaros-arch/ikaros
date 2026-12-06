/**
 * The point of this module is its failure mode, not its happy path: on iOS a
 * call to a plugin the bridge does not know is silently dropped and the
 * promise never settles (see src/gps/tcpClient.js). "Delete offline data"
 * awaits this, so a device on an older native build would hang on it forever
 * — hence the availability guard these tests pin down.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const isPluginAvailable = vi.fn();
const plugin = { size: vi.fn(), clear: vi.fn() };

vi.mock('@capacitor/core', () => ({
  Capacitor: { isPluginAvailable: (...args) => isPluginAvailable(...args) },
  registerPlugin: () => plugin,
}));

const { webCacheBytes, clearWebCache } = await import('../../src/offline/webCache');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('without the native plugin', () => {
  beforeEach(() => isPluginAvailable.mockReturnValue(false));

  it('reports no cache instead of awaiting a promise that never settles', async () => {
    expect(await webCacheBytes()).toBe(0);
    expect(plugin.size).not.toHaveBeenCalled();
  });

  it('clears nothing, and says so, rather than hanging', async () => {
    expect(await clearWebCache()).toBe(0);
    expect(plugin.clear).not.toHaveBeenCalled();
  });
});

describe('with the native plugin', () => {
  beforeEach(() => isPluginAvailable.mockReturnValue(true));

  it('passes the reported size through', async () => {
    plugin.size.mockResolvedValue({ bytes: 2_000_000_000 });
    expect(await webCacheBytes()).toBe(2_000_000_000);
  });

  it('reports the bytes freed', async () => {
    plugin.clear.mockResolvedValue({ freed: 1_500, bytes: 0 });
    expect(await clearWebCache()).toBe(1_500);
  });

  it('survives a rejecting native call — a cache purge is never worth failing the clear', async () => {
    plugin.clear.mockRejectedValue(new Error('nope'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await clearWebCache()).toBe(0);
  });
});
