/**
 * Which transports a build offers, and which is pre-selected. Browsers get
 * the server stream only; the native app adds Bluetooth (and the TCP stub).
 */
import { describe, it, expect } from 'vitest';
import { availableSources, defaultSourceId } from '../../src/gps/sources';

describe('availableSources', () => {
  const opts = (native, platform) => ({ native, platform, getTcpTarget: () => ({ host: '', port: 9001 }) });

  it('offers only the server stream in a browser', () => {
    expect(availableSources(opts(false, null)).map((s) => s.id)).toEqual(['ws']);
  });

  it('adds Bluetooth and TCP in the native app', () => {
    const ids = availableSources(opts(true, 'ios')).map((s) => s.id);
    expect(ids).toEqual(['ws', 'ble', 'tcp']);
  });

  // The TcpClient plugin exists for iOS only until the Android build brings its own.
  it('marks TCP unavailable on Android for now', () => {
    expect(availableSources(opts(true, 'ios')).find((s) => s.id === 'tcp').available).not.toBe(false);
    expect(availableSources(opts(true, 'android')).find((s) => s.id === 'tcp').available).toBe(false);
  });
});

describe('defaultSourceId', () => {
  it('prefers a configured server stream', () => {
    expect(defaultSourceId([{ id: 'ws', configured: true }, { id: 'ble' }])).toBe('ws');
  });

  // The Keros iPads may have no server in range; Bluetooth must not sit
  // behind an unconfigured default the user has to notice and change.
  it('falls back to the first usable source when the server is not configured', () => {
    expect(defaultSourceId([{ id: 'ws', configured: false }, { id: 'ble' }, { id: 'tcp', available: false }])).toBe('ble');
    expect(defaultSourceId([{ id: 'ble' }, { id: 'ws', configured: false }])).toBe('ble');
  });

  it('keeps an unconfigured server stream when it is the only usable source', () => {
    expect(defaultSourceId([{ id: 'ws', configured: false }, { id: 'tcp', available: false }])).toBe('ws');
  });

  it('never picks a source that is not available, unless there is nothing else', () => {
    expect(defaultSourceId([{ id: 'tcp', available: false }, { id: 'ble' }])).toBe('ble');
    expect(defaultSourceId([{ id: 'tcp', available: false }])).toBe('tcp');
    expect(defaultSourceId([])).toBeNull();
  });
});
