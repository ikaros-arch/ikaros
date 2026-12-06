/**
 * Pure helpers behind the raw-stream viewer: per-channel byte totals and a
 * framing verdict per channel, judged on its most recent bytes.
 */
import { sniffFraming } from './sniff';

/** Bytes per channel, so the channel carrying NMEA stands out even if it isn't parsing. */
export function channelTotals(raw) {
  const totals = {};
  for (const e of raw) {
    const key = e.channel ?? '?';
    totals[key] = (totals[key] ?? 0) + e.text.length;
  }
  return totals;
}

/** What each channel looks like, judged on its last ~1 kB. */
export function channelKinds(raw, tailBytes = 1024) {
  const tail = {};
  for (const e of raw) {
    const key = e.channel ?? '?';
    tail[key] = ((tail[key] ?? '') + e.text).slice(-tailBytes);
  }
  return Object.fromEntries(Object.entries(tail).map(([k, t]) => [k, sniffFraming(t)]));
}

/** Make CR/LF visible so a chunk boundary mid-sentence can be told from a line end. */
export const visibleLineEnds = (text) => text.replace(/\r/g, '␍').replace(/\n/g, '␊\n');

/** Plain-text export of a session: header, transport log, then the raw entries. */
export function formatRawExport({ sourceId, status, fixes, log, raw, hex, toHex }) {
  return [
    `# source=${sourceId ?? '-'} status=${status} antennas=${Object.keys(fixes ?? {}).join(',') || 'none'}`,
    ...log,
    '',
    ...raw.map((e) => `${e.at} [${e.channel ?? '?'}] ${hex ? toHex(e.text).replace(/\n/g, ' ') : e.text}`),
  ].join('\n');
}
