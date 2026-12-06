/**
 * Tests for encoding a label and handing it to the printer app.
 *
 * The encoder is hand-rolled (1-bit PNG via CompressionStream) because size
 * matters — the label travels inside a URL — so the parts that can be checked
 * without a canvas are checked here: thresholding, PNG structure, base64url,
 * and the deep link itself.
 */
import { describe, it, expect } from 'vitest';
import {
  buildPrintUrl,
  qrModulePx,
  crc32,
  DEFAULT_THRESHOLD,
  encode1BitPng,
  isInkPixel,
  NATIVE_PRINT_TARGET,
  NIIMBOT_APP_URL,
  packRgbaTo1Bit,
  prefersNativeApp,
  resolvePrintTarget,
  toBase64Url,
} from '../../src/helpers/labelPrint';

/** Build an RGBA buffer from a grid of booleans (true = black). */
const rgbaFrom = (grid, alpha = 255) => {
  const h = grid.length;
  const w = grid[0].length;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = grid[y][x] ? 0 : 255;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = alpha;
    }
  }
  return { data, w, h };
};

/** Read bit x of a packed scanline; true = black (bit clear). */
const isBlack = (row, x) => (row[x >> 3] & (0x80 >> (x & 7))) === 0;

describe('isInkPixel', () => {
  // Shared by the printed bitmap and the on-screen preview, so the two can't
  // disagree about what counts as ink.
  it('thresholds greys predictably', () => {
    expect(isInkPixel(DEFAULT_THRESHOLD, DEFAULT_THRESHOLD, DEFAULT_THRESHOLD, 255)).toBe(true);
    expect(isInkPixel(DEFAULT_THRESHOLD + 1, DEFAULT_THRESHOLD + 1, DEFAULT_THRESHOLD + 1, 255)).toBe(false);
  });

  it('treats transparent as blank label, not ink', () => {
    // An unpainted canvas is transparent black. Read naively that is maximum
    // ink, which would print a solid rectangle.
    expect(isInkPixel(0, 0, 0, 0)).toBe(false);
    expect(isInkPixel(0, 0, 0, 255)).toBe(true);
  });

  it('weights colour by luma rather than averaging channels', () => {
    // Pure blue is dark to the eye (0.114) and must become ink; pure green is
    // light (0.587) and must not. A flat average gets both wrong.
    expect(isInkPixel(0, 0, 255, 255)).toBe(true);
    expect(isInkPixel(0, 255, 0, 255)).toBe(false);
  });
});

describe('packRgbaTo1Bit', () => {
  it('packs 8 pixels per byte and pads rows to whole bytes', () => {
    const { data, w, h } = rgbaFrom([new Array(9).fill(false)]);
    const rows = packRgbaTo1Bit(data, w, h);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(2); // 9 px -> 2 bytes
  });

  it('maps black and white to the PNG convention (bit clear = black)', () => {
    const { data, w, h } = rgbaFrom([[true, false, true, false, false, false, false, false]]);
    const [row] = packRgbaTo1Bit(data, w, h);
    expect(isBlack(row, 0)).toBe(true);
    expect(isBlack(row, 1)).toBe(false);
    expect(isBlack(row, 2)).toBe(true);
  });

  it('leaves row padding white so short rows do not print a black edge', () => {
    // Bits beyond the image width are real pixels to the decoder. If they were
    // left clear, every label would gain a black stripe down its right side.
    const { data, w, h } = rgbaFrom([[true, true, true]]); // 3 px -> 5 padding bits
    const [row] = packRgbaTo1Bit(data, w, h);
    for (let x = 3; x < 8; x++) expect(isBlack(row, x)).toBe(false);
  });

  it('thresholds mid-greys predictably', () => {
    const mid = (level) => {
      const data = new Uint8ClampedArray([level, level, level, 255]);
      return isBlack(packRgbaTo1Bit(data, 1, 1)[0], 0);
    };
    expect(mid(DEFAULT_THRESHOLD)).toBe(true); // at the threshold -> ink
    expect(mid(DEFAULT_THRESHOLD + 1)).toBe(false);
    expect(mid(0)).toBe(true);
    expect(mid(255)).toBe(false);
  });

  it('treats transparent pixels as blank label, not ink', () => {
    // An unpainted canvas is transparent black. Read naively it is maximum ink,
    // which would print a solid rectangle.
    const { data, w, h } = rgbaFrom([[true, true]], 0);
    const [row] = packRgbaTo1Bit(data, w, h);
    expect(isBlack(row, 0)).toBe(false);
    expect(isBlack(row, 1)).toBe(false);
  });

  it('weights colour by luma rather than averaging channels', () => {
    // Pure blue is dark to the eye (0.114 luma) and must become ink; pure green
    // is light (0.587) and must not. A flat average would get both wrong.
    const blue = new Uint8ClampedArray([0, 0, 255, 255]);
    const green = new Uint8ClampedArray([0, 255, 0, 255]);
    expect(isBlack(packRgbaTo1Bit(blue, 1, 1)[0], 0)).toBe(true);
    expect(isBlack(packRgbaTo1Bit(green, 1, 1)[0], 0)).toBe(false);
  });
});

describe('crc32', () => {
  it('matches the known PNG test vector', () => {
    // "IEND" + no data — the CRC every PNG ends with, 0xAE426082.
    expect(crc32(new TextEncoder().encode('IEND'))).toBe(0xae426082);
  });
});

describe('encode1BitPng', () => {
  const build = async (grid) => {
    const { data, w, h } = rgbaFrom(grid);
    return { png: await encode1BitPng(w, h, packRgbaTo1Bit(data, w, h)), w, h };
  };

  it('produces a well-formed PNG: signature, IHDR, IDAT, IEND', async () => {
    const { png } = await build([[true, false], [false, true]]);
    expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // Compare bytes, not decoded text: TextDecoder('latin1') is windows-1252
    // and turns the CRC's 0x82 into U+201A (in Node 26, as in browsers).
    const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
    const text = String.fromCharCode(...png);
    expect(text.indexOf('IHDR')).toBe(12);
    expect(text).toContain('IDAT');
    expect([...png.slice(-8)]).toEqual([...ascii('IEND'), 0xae, 0x42, 0x60, 0x82]);
  });

  it('declares 1-bit greyscale and the right dimensions', async () => {
    const { png } = await build(Array.from({ length: 3 }, () => new Array(5).fill(false)));
    const view = new DataView(png.buffer, png.byteOffset);
    expect(view.getUint32(16)).toBe(5); // width
    expect(view.getUint32(20)).toBe(3); // height
    expect(png[24]).toBe(1); // bit depth
    expect(png[25]).toBe(0); // colour type: greyscale
  });

  it('stays small for the mostly-white content a label actually is', async () => {
    // The whole reason for encoding 1-bit by hand: this has to fit in a URL.
    const grid = Array.from({ length: 240 }, (_, y) =>
      Array.from({ length: 384 }, (_, x) => y % 56 > 20 && y % 56 < 40 && x % 7 < 3)
    );
    const { png } = await build(grid);
    expect(png.length).toBeLessThan(4096);
  });
});

describe('toBase64Url', () => {
  it('uses the URL-safe alphabet and drops padding', () => {
    // 0xfb 0xf0 -> "+/A=" in standard base64, which would need escaping in a URL.
    expect(toBase64Url(new Uint8Array([0x00, 0xfb, 0xf0]))).toBe('APvw');
    const encoded = toBase64Url(new Uint8Array([0xfb, 0xff, 0xbf]));
    expect(encoded).not.toMatch(/[+/=]/);
  });

  it('round-trips through the decoder the companion uses', () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xfb, 0xf0, 0xff]);
    const url = toBase64Url(bytes);
    const padded = url.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Uint8Array.from(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)), (c) => c.charCodeAt(0));
    expect([...decoded]).toEqual([...bytes]);
  });
});

describe('qrModulePx', () => {
  const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it('gives whole pixels per module', () => {
    // Fractional modules let the canvas anti-alias their edges; thresholding
    // that to 1 bit smears neighbours together and the code stops scanning.
    const px = qrModulePx(UUID, 220);
    expect(Number.isInteger(px)).toBe(true);
    expect(px).toBeGreaterThan(0);
  });

  it('leaves room for the 4-module quiet zone inside the box', () => {
    // 29 modules for a UUID at ECC M, plus 8 for the quiet zone = 37.
    expect(qrModulePx(UUID, 220)).toBe(Math.floor(220 / 37));
  });

  it('keeps modules big enough to scan off a thermal print', () => {
    // The label renders 576px wide onto 50mm of stock, so 1px ≈ 0.087mm. A
    // 220px box gives 5px ≈ 0.43mm per module, above the ~0.4mm where thermal
    // QR codes start failing. If the defaults change, this should complain.
    const mmPerPx = 50 / 576;
    expect(qrModulePx(UUID, 220) * mmPerPx).toBeGreaterThanOrEqual(0.4);
  });

  it('reports zero when the box cannot hold one pixel per module', () => {
    expect(qrModulePx(UUID, 20)).toBe(0);
    expect(qrModulePx('', 220)).toBe(0);
  });

  it('needs a bigger box at higher error correction', () => {
    // H is 37 modules against M's 29, so the same box yields smaller modules.
    expect(qrModulePx(UUID, 220, { qrEcc: 'H' })).toBeLessThan(qrModulePx(UUID, 220, { qrEcc: 'M' }));
  });
});

describe('buildPrintUrl', () => {
  it('builds a link the companion can parse', () => {
    const url = buildPrintUrl('/niimprint/', { png: 'AAAA', name: 'Bag 42', widthMm: 50, heightMm: 30 });
    const params = new URLSearchParams(url.slice(url.indexOf('?')));
    expect(url.startsWith('/niimprint/?')).toBe(true);
    expect(params.get('png')).toBe('AAAA');
    expect(params.get('name')).toBe('Bag 42');
    expect(params.get('w')).toBe('50');
    expect(params.get('h')).toBe('30');
  });

  it('omits optional parts rather than sending empty ones', () => {
    const url = buildPrintUrl('/niimprint/', { png: 'AAAA' });
    expect(url).not.toContain('name=');
    expect(url).not.toContain('w=');
    expect(url).not.toContain('h=');
  });

  it('ignores non-positive or non-numeric sizes', () => {
    for (const bad of [0, -5, NaN, Infinity, undefined, null, 'abc']) {
      expect(buildPrintUrl('/niimprint/', { png: 'AAAA', widthMm: bad })).not.toContain('w=');
    }
  });

  it('falls back to the default location when none is configured', () => {
    expect(buildPrintUrl(undefined, { png: 'AAAA' }).startsWith('/niimprint/?')).toBe(true);
    expect(buildPrintUrl('', { png: 'AAAA' }).startsWith('/niimprint/?')).toBe(true);
  });

  it('accepts a custom scheme, for the native iOS app', () => {
    expect(buildPrintUrl('niimbot://print', { png: 'AAAA' })).toBe('niimbot://print?png=AAAA');
  });

  it('refuses to build a link with no label', () => {
    expect(() => buildPrintUrl('/niimprint/', { png: '' })).toThrow();
  });
});

describe('choosing between the web companion and the native app', () => {
  const nav = (userAgent, platform, maxTouchPoints = 0) => ({ userAgent, platform, maxTouchPoints });

  const IPHONE = nav('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15', 'iPhone', 5);
  // iPadOS 13+ defaults to "Request Desktop Website": the UA and platform are
  // indistinguishable from a Mac, and only maxTouchPoints gives it away.
  const IPAD_DESKTOP_UA = nav(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    'MacIntel',
    5
  );
  const MAC = nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/127', 'MacIntel', 0);
  const ANDROID = nav('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/127', 'Linux armv8l', 5);

  it('sends iPhones to the native app', () => {
    expect(prefersNativeApp(IPHONE)).toBe(true);
  });

  it('sends an iPad to the native app even when it claims to be a Mac', () => {
    // The whole reason maxTouchPoints is consulted: matching "iPad" in the UA
    // would miss every modern iPad, which is exactly the Keros field fleet.
    expect(prefersNativeApp(IPAD_DESKTOP_UA)).toBe(true);
  });

  it('leaves a real Mac on the web companion', () => {
    // Same UA and platform as the iPad above; only the touch points differ.
    expect(prefersNativeApp(MAC)).toBe(false);
  });

  it('leaves Android on the web companion, where Web Bluetooth works', () => {
    expect(prefersNativeApp(ANDROID)).toBe(false);
  });

  it('does not assume a navigator exists', () => {
    expect(prefersNativeApp(undefined)).toBe(false);
    expect(prefersNativeApp({})).toBe(false);
  });

  it('routes the label to the app scheme or the configured URL accordingly', () => {
    expect(resolvePrintTarget('/niimprint/', IPAD_DESKTOP_UA)).toBe(NIIMBOT_APP_URL);
    expect(resolvePrintTarget('/niimprint/', ANDROID)).toBe('/niimprint/');
    expect(resolvePrintTarget(undefined, ANDROID)).toBe('/niimprint/');
  });

  // Inside the Capacitor shell the WebKit navigator still looks like an iPad,
  // so without this flag the native app would deep-link out of itself to the
  // companion instead of printing over its own BLE stack.
  it('prints in-process inside the native app, whatever the navigator says', () => {
    expect(resolvePrintTarget('/niimprint/', IPAD_DESKTOP_UA, true)).toBe(NATIVE_PRINT_TARGET);
    expect(resolvePrintTarget('/niimprint/', ANDROID, true)).toBe(NATIVE_PRINT_TARGET);
  });

  it('does not go native in a browser just because the flag is absent or false', () => {
    expect(resolvePrintTarget('/niimprint/', IPAD_DESKTOP_UA, false)).toBe(NIIMBOT_APP_URL);
    expect(resolvePrintTarget('/niimprint/', ANDROID, undefined)).toBe('/niimprint/');
  });

  it('builds a launchable app URL carrying the label', () => {
    const url = buildPrintUrl(resolvePrintTarget('/niimprint/', IPHONE), { png: 'AAAA', name: 'Pot bag 245' });
    expect(url.startsWith('niimbot://print?')).toBe(true);
    expect(new URL(url).searchParams.get('png')).toBe('AAAA');
    expect(new URL(url).searchParams.get('name')).toBe('Pot bag 245');
  });
});
