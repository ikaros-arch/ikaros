/**
 * Bytes → Fix, shared by every byte-stream transport (BLE, TCP; serial/Classic
 * later). Only the WebSocket source bypasses it, because gnss-server sends
 * ready-made Fix objects.
 *
 * `createNmeaPipeline` is the pure core (LineSplitter → FixAssembler from
 * @ikaros-arch/gnss-core). `createChannelReader` wraps it with what a source
 * does for each incoming chunk: mirror the raw bytes to the viewer, say once
 * what the channel looks like, parse, and hand fixes/errors to the sink.
 */
import { FixAssembler, LineSplitter } from '@ikaros-arch/gnss-core';
import { receiverHint, sniffFraming } from './sniff';

/** The CRS gnss-core pre-registers; matches gnss-server's default. */
export const DEFAULT_OUTPUT_CRS = 'EPSG:32635';

/** Bytes to gather on a channel before saying what it looks like. */
export const SNIFF_BYTES = 64;

/**
 * Pure; `feed(chunk)` returns every Fix completed by that chunk.
 *
 * @param {{
 *   antennaId: string, label?: string, outputCrs?: string,
 *   transport?: { remoteIp: string, remotePort: number },
 *   onOverflow?: (n: number) => void,
 * }} opts
 */
export function createNmeaPipeline({ antennaId, label, outputCrs = DEFAULT_OUTPUT_CRS, transport, onOverflow }) {
  const splitter = new LineSplitter(undefined, onOverflow);
  const assembler = new FixAssembler({
    antennaId,
    label,
    outputCrs,
    // Non-TCP transports put the device id here and 0 for the port (gnss-core Fix.conn).
    transport: transport ?? { remoteIp: antennaId, remotePort: 0 },
  });
  const decoder = new TextDecoder();

  return {
    /** @param {DataView|ArrayBuffer|Uint8Array|string} chunk */
    feed(chunk) {
      const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
      const fixes = [];
      for (const line of splitter.push(text)) {
        const fix = assembler.feed(line);
        if (fix) fixes.push(fix);
      }
      return fixes;
    },
    /** Lossless byte-per-char text of a chunk, for the raw viewer. */
    decode: (chunk) => (typeof chunk === 'string' ? chunk : bytesToBinaryString(chunk)),
    reset: () => assembler.reset(),
  };
}

/**
 * One char per byte, char code = byte value, so the viewer can hex-dump it and
 * the sniffer can read binary framing; utf-8 would collapse non-ASCII into U+FFFD.
 * Not `TextDecoder('latin1')`: per the WHATWG spec that label is windows-1252,
 * which remaps 0x80–0x9F (0x82 → U+201A). Browsers/WKWebView always did that;
 * Node does from v26.
 *
 * @param {DataView|ArrayBuffer|Uint8Array} chunk
 */
function bytesToBinaryString(chunk) {
  const bytes = ArrayBuffer.isView(chunk)
    ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    : new Uint8Array(chunk);
  let out = '';
  // In slices, so a large chunk can't overflow fromCharCode's argument list.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return out;
}

/**
 * Everything a source does with one channel's chunks. Returns a function to
 * call per chunk.
 *
 * @param {{
 *   pipeline: ReturnType<typeof createNmeaPipeline>,
 *   channel: string,
 *   deviceName?: string,
 *   sink: import('./gpsStore').GpsSink,
 *   log: (line: string) => void,
 *   prefix?: string,
 * }} opts
 */
export function createChannelReader({ pipeline, channel, deviceName, sink, log, prefix = '' }) {
  let sniffed = '';
  let verdict = null;
  return (chunk) => {
    const raw = pipeline.decode(chunk);
    sink.onRaw?.({ channel, text: raw });
    if (!verdict) {
      sniffed += raw;
      if (sniffed.length >= SNIFF_BYTES) {
        verdict = sniffFraming(sniffed);
        log(`${prefix}${channel}: looks like ${verdict.kind} (${Math.round(verdict.printable * 100)}% printable)${verdict.hint ? ` — ${verdict.hint}` : ''}`);
        const specific = receiverHint(deviceName, verdict);
        if (specific) log(`${prefix}${channel}: ${specific}`);
      }
    }
    let fixes;
    try {
      fixes = pipeline.feed(chunk);
    } catch (error) {
      sink.onError(error);
      return;
    }
    for (const fix of fixes) sink.onFix(fix);
  };
}

/** Decode a base64 string (as the native plugins deliver bytes) to a Uint8Array. */
export function base64ToBytes(base64) {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
