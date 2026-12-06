/**
 * The scanner serves zxing-wasm's .wasm file itself (services/qrScanner.js)
 * instead of letting barcode-detector fetch it from a CDN. That only works
 * while the directly-installed zxing-wasm is the exact version
 * barcode-detector was built against: a mismatched .wasm loads and then
 * fails, or misreads, at scan time in the apothiki — not at build time.
 * Bump both together:  npm install --save-exact barcode-detector@X zxing-wasm@Y
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ZXING_WASM_VERSION } from 'barcode-detector/ponyfill';

// vitest runs from app/; import.meta.url is not a file: URL under happy-dom.
const readJson = (...parts) => JSON.parse(readFileSync(join(process.cwd(), ...parts), 'utf8'));
const pkg = (name) => readJson('node_modules', name, 'package.json');

describe('QR scanner dependencies', () => {
  it('serves the zxing-wasm build that barcode-detector expects', () => {
    expect(pkg('zxing-wasm').version).toBe(ZXING_WASM_VERSION);
  });

  it('pins both packages exactly, so they cannot drift on an install', () => {
    const app = readJson('package.json');
    expect(app.dependencies['barcode-detector']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(app.dependencies['zxing-wasm']).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
