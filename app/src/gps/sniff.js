/**
 * Guess what a receiver is sending from the first bytes, so the raw viewer
 * can say "this is RTCM3, not NMEA" instead of showing mojibake. Pure.
 *
 * Text is expected latin1-decoded (one char per byte, lossless), which is how
 * the sources hand raw chunks to the store.
 */

const PRINTABLE = /[\x20-\x7e\r\n\t]/;

/** Share of bytes that are printable ASCII / whitespace, 0..1. */
export function printableRatio(text) {
  if (!text) return 0;
  let n = 0;
  for (const ch of text) if (PRINTABLE.test(ch)) n += 1;
  return n / text.length;
}

/**
 * @param {string} text latin1 text of one or more concatenated chunks
 * @returns {{ kind: 'nmea'|'rtcm3'|'ubx'|'erb'|'sbf'|'text'|'binary'|'empty', printable: number, hint?: string }}
 */
export function sniffFraming(text) {
  if (!text) return { kind: 'empty', printable: 0 };
  const printable = printableRatio(text);
  const code = (i) => text.charCodeAt(i);

  // Framing markers; each format's preamble is distinctive enough to test in order.
  if (/\$(GP|GN|GL|GA|GB|GQ|BD|P)[A-Z]{2,3},/.test(text)) return { kind: 'nmea', printable };
  if (indexOfPair(text, 0xb5, 0x62) >= 0) {
    return { kind: 'ubx', printable, hint: 'u-blox UBX binary — set the receiver\'s output format to NMEA.' };
  }
  if (indexOfPair(text, 0x45, 0x52) >= 0 && printable < 0.6) {
    return { kind: 'erb', printable, hint: 'Emlid ERB binary — set Position output format to NMEA in Emlid Flow.' };
  }
  if (text.startsWith('$@')) return { kind: 'sbf', printable, hint: 'Septentrio SBF binary — enable NMEA output instead.' };
  if (looksLikeRtcm3(text, code)) {
    return { kind: 'rtcm3', printable, hint: 'RTCM3 corrections — this is the base *correction* output; route *Position output* (NMEA) to Bluetooth instead.' };
  }
  if (printable > 0.9) return { kind: 'text', printable };
  return { kind: 'binary', printable, hint: 'Binary data of an unknown kind — check the output format on the receiver.' };
}

function indexOfPair(text, a, b) {
  for (let i = 0; i + 1 < text.length; i++) if (text.charCodeAt(i) === a && text.charCodeAt(i + 1) === b) return i;
  return -1;
}

/** RTCM3 frames start 0xD3, then 6 reserved zero bits and a 10-bit length; look for two consistent frames. */
function looksLikeRtcm3(text, code) {
  for (let i = 0; i + 2 < text.length; i++) {
    if (code(i) !== 0xd3 || (code(i + 1) & 0xfc) !== 0) continue;
    const len = ((code(i + 1) & 0x03) << 8) | code(i + 2);
    const next = i + 3 + len + 3; // header + payload + CRC24
    if (next + 1 < text.length) return code(next) === 0xd3 && (code(next + 1) & 0xfc) === 0;
    return len > 0 && len < 1024; // only one frame visible; plausible length is the best we can do
  }
  return false;
}

/** Hex dump of latin1 text, space-separated, 16 bytes per line. */
export function toHex(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) bytes.push(text.charCodeAt(i).toString(16).padStart(2, '0'));
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16) lines.push(bytes.slice(i, i + 16).join(' '));
  return lines.join('\n');
}

/**
 * Receiver-specific explanation when a device speaks binary on BLE, from what
 * we know of the hardware. Pure; null when there is nothing to add.
 *
 * Emlid Reach (verified on an RS3, 2026-09-29): the BLE service is Emlid
 * Flow's own control protocol. NMEA over Bluetooth is Classic SPP, which iOS
 * only allows for MFi-certified units (RS4/RS4 Pro from fw 34.4, RX, RX2) and
 * then via Apple's ExternalAccessory framework, not GATT.
 *
 * @param {string|undefined} deviceName
 * @param {{kind: string}} verdict from sniffFraming
 * @returns {string|null}
 */
export function receiverHint(deviceName, verdict) {
  if (!deviceName || verdict.kind === 'nmea') return null;
  if (/reach/i.test(deviceName)) {
    return 'This is an Emlid Reach: its BLE channel is Emlid Flow\'s control protocol, not NMEA. '
      + 'Reach cannot stream NMEA to a third-party iOS app over Bluetooth unless it is MFi-certified '
      + '(RS4/RS4 Pro fw ≥ 34.4, RX, RX2), and then only via ExternalAccessory, not BLE. '
      + 'For an RS3 use Position streaming → TCP over Wi-Fi (the GNSS server or a TCP source), or a BLE bridge.';
  }
  return null;
}
