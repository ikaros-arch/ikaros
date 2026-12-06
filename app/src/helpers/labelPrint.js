/**
 * Printing a label: canvas render → 1-bit PNG → deep link into the Niimbot
 * companion app (ikaros-niim), which does the Bluetooth work.
 *
 * Why a deep link rather than printing here: the Keros field fleet is mixed.
 * Safari/iOS has no Web Bluetooth at all, so an in-app print path would cover
 * only the Android half and would need a full native port for the rest. The
 * companion already exists as a PWA *and* as a native iOS app doing Capacitor
 * BLE, so handing it a finished label covers both device classes on one path,
 * and keeps the Bluetooth stack out of this repo entirely.
 *
 * Why we encode 1-bit PNGs by hand instead of `canvas.toDataURL()`:
 *  - Size. The label travels inside a URL. A real label (text, rules, symbols,
 *    a QR) is ~2.2 KB as 1-bit; the same thing as canvas RGBA is several times
 *    that, which eats the margin a deep link gives us.
 *  - Fidelity. The printer is 1-bit anyway. Thresholding here means we choose
 *    where the cut falls rather than letting anti-aliased grey be rounded off
 *    somewhere downstream.
 */
import qrcode from 'qrcode-generator';
import { layoutLabel, LABEL_DEFAULTS, missingLabelFields } from 'helpers/label';

/** Pixels at or below this luminance become black. Mid-grey. */
export const DEFAULT_THRESHOLD = 128;

/**
 * Where an iPad's label goes instead of the web companion.
 *
 * Safari has no Web Bluetooth, so the served-at-/niimprint/ PWA can render the
 * job and then refuse to print it. The native app (ikaros-niim, Capacitor +
 * Capacitor BLE) registers this scheme in its Info.plist and parses the same
 * query string, so the label itself travels identically — only the door changes.
 *
 * A constant rather than an environment variable on purpose: the scheme is
 * compiled into the iOS app, so it is the same for every deployment, and one
 * more build-time variable would be one more thing to keep in sync across
 * `.env`, `Dockerfile.app` and both compose services.
 *
 * The long-term answer is a universal link, which would let a single https URL
 * open the app when installed and fall back to the PWA when not — but that
 * needs the Associated Domains entitlement (so, the Apple Developer Program)
 * and an `apple-app-site-association` file on this origin. See ikaros-niim
 * plan.md Phase 4.
 */
export const NIIMBOT_APP_URL = 'niimbot://print';

/**
 * Sentinel target: print in-process over Capacitor BLE, no URL involved.
 *
 * Inside the native Ikaros app there is no hand-off at all — the app owns the
 * Bluetooth stack (via @ikaros-arch/niim-print) and the label never leaves the
 * page. Kept as a string so `resolvePrintTarget` stays a single pure function
 * with one return type.
 */
export const NATIVE_PRINT_TARGET = 'native';

/* ------------------------------------------------------------------ canvas */

/**
 * Render a label to a canvas.
 *
 * Painted pure black on pure white: the printer encodes to 1 bit, so grey is a
 * coin toss at the threshold.
 *
 * Pass `options.canvas` to draw into an existing element — the preview
 * component does this so what's on screen is the same bitmap that gets printed,
 * rather than a second rendering that could drift.
 *
 * @param {import('helpers/label').LabelFields} fields
 * @param {Partial<typeof LABEL_DEFAULTS> & {canvas?: HTMLCanvasElement}} [options]
 * @returns {HTMLCanvasElement}
 */
export function renderLabel(fields, options = {}) {
  const o = { ...LABEL_DEFAULTS, ...options };
  const canvas = options.canvas ?? document.createElement('canvas');
  canvas.width = o.widthPx;
  canvas.height = o.heightPx;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not get a 2D canvas context for the bag label.');

  const fontOf = (fontPx) => `${o.fontWeight} ${fontPx}px ${o.fontFamily}`;
  const measure = (text, fontPx) => {
    ctx.font = fontOf(fontPx);
    return ctx.measureText(text).width;
  };

  const layout = layoutLabel(fields, measure, o);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, o.widthPx, o.heightPx);

  if (o.borderPx > 0) {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = o.borderPx;
    ctx.strokeRect(o.borderPx / 2, o.borderPx / 2, o.widthPx - o.borderPx, o.heightPx - o.borderPx);
  }

  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'middle';
  layout.texts.forEach((placed) => {
    ctx.font = fontOf(placed.fontPx);
    ctx.textAlign = placed.align;
    ctx.fillText(placed.text, placed.x, placed.y);
  });

  if (layout.qr) drawQrCode(ctx, layout.qr, o);

  return canvas;
}

/**
 * Draw a QR code inside the box the layout reserved.
 *
 * Every module is a whole number of pixels. A fractional module size would let
 * the canvas anti-alias module edges, and thresholding that to 1 bit smears
 * neighbouring modules together — the usual reason a printed QR won't scan. The
 * code is then centred in whatever space the rounding leaves over.
 *
 * The quiet zone is drawn *inside* the box (4 modules, as the spec requires)
 * rather than relying on the label's own margin, so the code stays scannable
 * even when the box sits near an edge.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{data: string, x: number, y: number, size: number}} box
 * @param {typeof LABEL_DEFAULTS} o
 */
function drawQrCode(ctx, box, o) {
  const qr = qrcode(0, o.qrEcc); // 0 = pick the smallest version that fits
  qr.addData(box.data);
  qr.make();

  const count = qr.getModuleCount();
  const quiet = Math.max(0, o.qrQuietModules);
  const modulePx = Math.floor(box.size / (count + 2 * quiet));
  if (modulePx < 1) return; // no room for even one pixel per module

  const drawn = (count + 2 * quiet) * modulePx;
  const originX = box.x + Math.floor((box.size - drawn) / 2) + quiet * modulePx;
  const originY = box.y + Math.floor((box.size - drawn) / 2) + quiet * modulePx;

  ctx.fillStyle = '#000000';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(originX + col * modulePx, originY + row * modulePx, modulePx, modulePx);
      }
    }
  }
}

/**
 * Module size the QR will actually be drawn at, in label pixels — 0 when it
 * won't fit. Exposed so the physical module size can be checked without a
 * canvas: below roughly 0.4mm a thermal print stops scanning reliably.
 *
 * @param {string} data
 * @param {number} boxSize
 * @param {Partial<typeof LABEL_DEFAULTS>} [options]
 */
export function qrModulePx(data, boxSize, options = {}) {
  const o = { ...LABEL_DEFAULTS, ...options };
  if (!data) return 0;
  const qr = qrcode(0, o.qrEcc);
  qr.addData(data);
  qr.make();
  return Math.max(0, Math.floor(boxSize / (qr.getModuleCount() + 2 * Math.max(0, o.qrQuietModules))));
}

/* ------------------------------------------------------- 1-bit PNG encoding */

/**
 * Threshold RGBA pixels into packed 1-bit scanlines, PNG convention (bit set =
 * white, clear = black), 8 pixels per byte, rows padded to whole bytes.
 *
 * Pure, so it can be tested without a canvas.
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba  4 bytes per pixel, row-major.
 * @param {number} width
 * @param {number} height
 * @param {number} [threshold]
 * @returns {Uint8Array[]} one packed scanline per row
 */
export function isInkPixel(r, g, b, a, threshold = DEFAULT_THRESHOLD) {
  // Transparent counts as white: an unpainted canvas is blank label, not ink.
  if (a < 128) return false;
  // Rec. 601 luma, which is what eyes (and thermal heads) respond to. A flat
  // channel average would make pure blue too light and pure green too dark.
  return 0.299 * r + 0.587 * g + 0.114 * b <= threshold;
}

export function packRgbaTo1Bit(rgba, width, height, threshold = DEFAULT_THRESHOLD) {
  const bytesPerRow = Math.ceil(width / 8);
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = new Uint8Array(bytesPerRow).fill(0xff); // start all-white
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (isInkPixel(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3], threshold)) {
        row[x >> 3] &= ~(0x80 >> (x & 7));
      }
    }
    rows.push(row);
  }
  return rows;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 as PNG chunks require. */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** zlib-compress with the platform's own deflate — no library needed. */
async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('CompressionStream is unavailable — a browser from 2023 or later is required to print labels.');
  }
  // 'deflate' is zlib-wrapped (RFC 1950), which is what a PNG IDAT expects;
  // 'deflate-raw' would produce an unreadable image.
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Assemble packed 1-bit scanlines into a PNG.
 *
 * Filter 0 (None) on every scanline: for 1-bit line art the adaptive filters
 * rarely beat it and cost complexity we don't need here.
 *
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array[]} rows packed scanlines from packRgbaTo1Bit
 * @returns {Promise<Uint8Array>}
 */
export async function encode1BitPng(width, height, rows) {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 0; // colour type: greyscale
  // [10] compression, [11] filter, [12] interlace all 0

  const bytesPerRow = rows[0]?.length ?? 0;
  const raw = new Uint8Array(rows.length * (bytesPerRow + 1));
  rows.forEach((row, y) => {
    raw[y * (bytesPerRow + 1)] = 0; // filter type: None
    raw.set(row, y * (bytesPerRow + 1) + 1);
  });

  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', await deflate(raw)),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

/** Base64url — the URL-safe alphabet, unpadded. What goes in the deep link. */
export function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Flatten a rendered canvas to pure black and white in place, using the same
 * ink test as the printed bitmap.
 *
 * The preview calls this so the user sees the actual 1-bit result — including
 * whether small text survives thresholding — rather than a smoothly
 * anti-aliased version of it that the printer will never produce.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {number} [threshold]
 */
export function flattenCanvasTo1Bit(canvas, threshold = DEFAULT_THRESHOLD) {
  const ctx = canvas.getContext('2d');
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const value = isInkPixel(data[i], data[i + 1], data[i + 2], data[i + 3], threshold) ? 0 : 255;
    data[i] = data[i + 1] = data[i + 2] = value;
    data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/**
 * Render a label and encode it as a base64url 1-bit PNG.
 *
 * @param {import('helpers/label').LabelFields} fields
 * @param {Partial<typeof LABEL_DEFAULTS> & {threshold?: number}} [options]
 * @returns {Promise<string>}
 */
export async function renderLabelPng(fields, options = {}) {
  const canvas = renderLabel(fields, options);
  const ctx = canvas.getContext('2d');
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rows = packRgbaTo1Bit(data, canvas.width, canvas.height, options.threshold ?? DEFAULT_THRESHOLD);
  return toBase64Url(await encode1BitPng(canvas.width, canvas.height, rows));
}

/* ------------------------------------------------------------- the deep link */

/**
 * Build the companion URL carrying a finished label.
 *
 * @param {string} baseUrl  Where the companion is served, e.g. "/niimprint/".
 * @param {{png: string, name?: string, widthMm?: number, heightMm?: number}} job
 * @returns {string}
 */
export function buildPrintUrl(baseUrl, { png, name, widthMm, heightMm }) {
  if (!png) throw new Error('buildPrintUrl needs an encoded label.');
  const base = (baseUrl || '/niimprint/').replace(/\?.*$/, '');
  const params = new URLSearchParams();
  // base64url is already URL-safe, but appending via URLSearchParams keeps the
  // rest of the query correctly encoded.
  params.set('png', png);
  if (name) params.set('name', name);
  if (Number.isFinite(widthMm) && widthMm > 0) params.set('w', String(widthMm));
  if (Number.isFinite(heightMm) && heightMm > 0) params.set('h', String(heightMm));
  return `${base}${base.includes('?') ? '&' : '?'}${params.toString()}`;
}

/**
 * Does this device need the native app rather than the web companion?
 *
 * True for iPhone/iPad/iPod, which have no Web Bluetooth in any browser — the
 * restriction is WebKit-wide, so Chrome on iOS is no escape.
 *
 * The `maxTouchPoints` clause is the one that matters in practice: since iPadOS
 * 13, an iPad reports itself as `MacIntel` with a desktop user agent, so
 * matching on "iPad" alone silently misses every modern iPad — precisely the
 * devices the Keros team will be carrying.
 *
 * @param {Navigator} [nav]
 * @returns {boolean}
 */
export function prefersNativeApp(nav = typeof navigator === 'undefined' ? undefined : navigator) {
  if (!nav) return false;
  const platform = nav.platform ?? '';
  const ua = nav.userAgent ?? '';
  if (/iPad|iPhone|iPod/.test(ua) || /iPad|iPhone|iPod/.test(platform)) return true;
  // iPadOS 13+ masquerading as a Mac. A real Mac reports 0 touch points, and a
  // touchscreen Mac doesn't exist; Safari on iPadOS reports 5.
  return platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1;
}

/**
 * Pick where this device's label should go.
 *
 * Three doors, in priority order:
 *  1. `'native'` — we *are* the native app; print in-process.
 *  2. `niimbot://` — iOS Safari (no Web Bluetooth); hand off to the companion app.
 *  3. the web companion URL — Android/desktop Chrome, which has Web Bluetooth.
 *
 * @param {string} [baseUrl] Where the web companion is served.
 * @param {Navigator} [nav]
 * @param {boolean} [native] Running inside the Capacitor shell (see helpers/platform).
 * @returns {string}
 */
export function resolvePrintTarget(baseUrl, nav, native = false) {
  if (native) return NATIVE_PRINT_TARGET;
  return prefersNativeApp(nav) ? NIIMBOT_APP_URL : baseUrl || '/niimprint/';
}

/**
 * Render a label and print it — in-process when we are the native app,
 * otherwise by handing it to the companion.
 *
 * Three deliveries, because the three platforms behave differently:
 *  - **Native app** (the Capacitor shell): render to a canvas and print it right
 *    here over Capacitor BLE through `options.printer` (a session from
 *    helpers/printer.js). No URL, no size limit, no leaving the form.
 *  - **Web companion** (Android/desktop Chrome) opens in a new tab, so Ikaros
 *    stays put and the user returns to the form they were filling in.
 *  - **Companion app** (iOS Safari) is launched by assigning `location.href`. A
 *    custom scheme must not go through `window.open`, which iOS treats as a
 *    popup and blocks; iOS intercepts the navigation, so the Ikaros page stays
 *    put here too — unless the app isn't installed, which a custom scheme cannot
 *    detect. A universal link would degrade gracefully instead; see
 *    `NIIMBOT_APP_URL`.
 *
 * Must be called from a user gesture (it is — the Print button): iOS ignores
 * scheme launches that aren't, and the BLE chooser needs one too.
 *
 * @param {import('helpers/label').LabelFields} fields
 * @param {{
 *   baseUrl?: string, name?: string, widthMm?: number, heightMm?: number,
 *   navigator?: Navigator, native?: boolean,
 *   printer?: { printCanvas(canvas: HTMLCanvasElement): Promise<void> },
 * } & Partial<typeof LABEL_DEFAULTS>} [options]
 * @returns {Promise<string>} the target used (URL, or `'native'`), for logging/tests
 */
export async function printLabel(fields, options = {}) {
  const missing = missingLabelFields(fields);
  if (missing.length) {
    throw new Error(`Cannot print — missing: ${missing.join(', ')}.`);
  }
  const nav = options.navigator ?? (typeof navigator === 'undefined' ? undefined : navigator);
  const target = resolvePrintTarget(options.baseUrl, nav, options.native);

  if (target === NATIVE_PRINT_TARGET) {
    if (!options.printer) throw new Error('In-process printing needs a printer session.');
    // The printer session does the 1-bit threshold and DPI scaling itself, so
    // the canvas goes over as rendered.
    await options.printer.printCanvas(renderLabel(fields, options));
    return target;
  }

  const png = await renderLabelPng(fields, options);
  const url = buildPrintUrl(target, {
    png,
    name: options.name ?? `${fields.itemPrefix ?? 'Bag'} ${fields.itemNumber}`,
    widthMm: options.widthMm,
    heightMm: options.heightMm,
  });
  if (target === NIIMBOT_APP_URL) {
    window.location.href = url;
  } else {
    window.open(url, '_blank', 'noopener');
  }
  return url;
}
