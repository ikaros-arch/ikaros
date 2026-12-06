/**
 * QR detection for the apothiki check-in (#55, step 5).
 *
 * Uses the `barcode-detector` ponyfill — the standard BarcodeDetector API
 * implemented with zxing-cpp compiled to WebAssembly — on every device, rather
 * than the browser's own detector where one exists. iOS Safari has none, and
 * one engine everywhere means an iPad and an Android phone read a smudged
 * label the same way.
 *
 * The .wasm file is served by us (Vite emits it as an asset) instead of the
 * package's default jsDelivr URL, so scanning works on the apothiki's
 * connection and under our CSP. `zxing-wasm` is a direct dependency pinned
 * to the version barcode-detector expects; tests/services/qrScanner.test.js
 * fails if the two drift apart.
 */
import { BarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

let prepared = false;

function prepare() {
  if (prepared) return;
  prepareZXingModule({
    overrides: {
      locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
    },
  });
  prepared = true;
}

/**
 * A detector for QR codes only — the labels carry nothing else, and fewer
 * formats means fewer false reads and faster frames.
 *
 * @returns {{ detect(source: CanvasImageSource): Promise<Array<{rawValue: string}>> }}
 */
export function createQrDetector() {
  prepare();
  return new BarcodeDetector({ formats: ['qr_code'] });
}
