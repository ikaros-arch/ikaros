import { describe, it, expect } from 'vitest';
import { isConnectivityError } from '../../src/offline/networkError';

describe('isConnectivityError', () => {
  it('is true for a request that never got a reply (dropped connection, timeout, DNS)', () => {
    expect(isConnectivityError(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }))).toBe(true);
    expect(isConnectivityError(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }))).toBe(true);
    expect(isConnectivityError(new Error('plain'))).toBe(true);
  });

  it('is false for any HTTP reply, including the 401 an expired token gets after a long offline spell', () => {
    for (const status of [400, 401, 403, 404, 502]) {
      expect(isConnectivityError(Object.assign(new Error(`HTTP ${status}`), { response: { status } }))).toBe(false);
    }
  });

  it('is false for a cancelled request and for no error at all', () => {
    expect(isConnectivityError(Object.assign(new Error('cancelled'), { code: 'ERR_CANCELED' }))).toBe(false);
    expect(isConnectivityError(undefined)).toBe(false);
  });
});
