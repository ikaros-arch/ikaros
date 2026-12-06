/**
 * The native gate must be false everywhere except inside the Capacitor shell,
 * since every browser deployment shares this bundle.
 */
import { describe, it, expect } from 'vitest';
import { isNativeApp, nativePlatform, resolveServerUrl } from '../../src/helpers/platform';

const fakeCap = (native, platform) => ({
  isNativePlatform: () => native,
  getPlatform: () => platform,
});

describe('isNativeApp', () => {
  it('is false in a plain browser', () => {
    expect(isNativeApp(fakeCap(false, 'web'))).toBe(false);
  });

  it('is false without the Capacitor runtime at all', () => {
    expect(isNativeApp(undefined)).toBe(false);
    expect(isNativeApp({})).toBe(false);
  });

  it('is true inside the native shell', () => {
    expect(isNativeApp(fakeCap(true, 'ios'))).toBe(true);
  });

  it('defaults to the real Capacitor object, which reports web under vitest', () => {
    expect(isNativeApp()).toBe(false);
  });
});

describe('nativePlatform', () => {
  it('reports the platform only when native', () => {
    expect(nativePlatform(fakeCap(true, 'ios'))).toBe('ios');
    expect(nativePlatform(fakeCap(true, 'android'))).toBe('android');
    expect(nativePlatform(fakeCap(false, 'web'))).toBeNull();
  });
});

describe('resolveServerUrl', () => {
  const domain = 'ikaros.example.org';

  it('keeps a relative path relative on an https page (browser, hosted shell)', () => {
    expect(resolveServerUrl('/wiki', domain, 'https://ikaros.example.org')).toBe('/wiki');
    expect(resolveServerUrl('/niimprint/', domain, 'http://localhost:3000')).toBe('/niimprint/');
  });

  // In the bundled app "/wiki" would resolve into the app bundle itself.
  it('makes it absolute on the deployment host inside the bundled app', () => {
    expect(resolveServerUrl('/wiki', domain, 'capacitor://localhost')).toBe('https://ikaros.example.org/wiki');
    expect(resolveServerUrl('wiki', domain, 'capacitor://localhost')).toBe('https://ikaros.example.org/wiki');
    expect(resolveServerUrl('/wiki', domain, null)).toBe('https://ikaros.example.org/wiki');
  });

  it('passes absolute URLs and empty values through untouched', () => {
    expect(resolveServerUrl('https://wiki.example.org', domain, 'capacitor://localhost')).toBe('https://wiki.example.org');
    expect(resolveServerUrl('', domain, 'capacitor://localhost')).toBe('');
    expect(resolveServerUrl(undefined, domain, 'capacitor://localhost')).toBeUndefined();
  });
});
