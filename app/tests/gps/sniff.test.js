/**
 * The sniffer is what turns "garbled bytes" in the raw viewer into "this is
 * RTCM3, route Position output instead". Each format's real preamble is used.
 */
import { describe, it, expect } from 'vitest';
import { printableRatio, receiverHint, sniffFraming, toHex } from '../../src/gps/sniff';

const latin1 = (...bytes) => String.fromCharCode(...bytes);

describe('sniffFraming', () => {
  it('recognises NMEA from any common talker', () => {
    expect(sniffFraming('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47\r\n').kind).toBe('nmea');
    expect(sniffFraming('garbage before $GNRMC,1,2,3').kind).toBe('nmea');
    expect(sniffFraming('$PUBX,00,').kind).toBe('nmea');
  });

  // Emlid "Correction output → Bluetooth" instead of "Position output": frames
  // are 0xD3, 6 zero bits + 10-bit length, payload, CRC24.
  it('recognises RTCM3 by two consistent frames, and by one plausible frame', () => {
    const frame = (len) => latin1(0xd3, (len >> 8) & 0x03, len & 0xff, ...Array(len).fill(0x42), 0x01, 0x02, 0x03);
    const two = frame(5) + frame(20);
    const v = sniffFraming(two);
    expect(v.kind).toBe('rtcm3');
    expect(v.hint).toMatch(/Position output/);
    expect(sniffFraming(frame(300)).kind).toBe('rtcm3');
  });

  it('recognises UBX and ERB binary, and SBF', () => {
    expect(sniffFraming(latin1(0xb5, 0x62, 0x01, 0x07, 0x5c, 0x00, 0x99, 0xaa)).kind).toBe('ubx');
    // ERB: 'E' 'R' preamble, then binary — must not be mistaken for prose containing "ER".
    expect(sniffFraming(latin1(0x45, 0x52, 0x01, 0x14, 0x00, 0x88, 0x91, 0xff, 0x00, 0x02)).kind).toBe('erb');
    expect(sniffFraming('$@' + latin1(0x11, 0x22, 0xf0, 0x0f)).kind).toBe('sbf');
  });

  it('calls readable prose text, and the rest binary, with a printable ratio', () => {
    expect(sniffFraming('ERROR: not ready\r\n')).toMatchObject({ kind: 'text' });
    const v = sniffFraming(latin1(0x00, 0x80, 0xff, 0x9c, 0x41, 0x00, 0xee));
    expect(v.kind).toBe('binary');
    expect(v.printable).toBeCloseTo(1 / 7, 3);
    expect(sniffFraming('')).toEqual({ kind: 'empty', printable: 0 });
  });
});

describe('printableRatio / toHex', () => {
  it('counts ASCII and whitespace as printable', () => {
    expect(printableRatio('abc\r\n')).toBe(1);
    expect(printableRatio(latin1(0x00, 0x41))).toBe(0.5);
  });

  it('dumps 16 bytes per line, two hex digits each', () => {
    expect(toHex(latin1(0xd3, 0x00, 0x05))).toBe('d3 00 05');
    expect(toHex('A'.repeat(18)).split('\n')).toEqual(['41 '.repeat(16).trim(), '41 41']);
  });
});

describe('receiverHint', () => {
  // Verified on an RS3 2026-09-29: binary on BLE even with NMEA streaming on.
  it('explains the Emlid BLE situation when a Reach speaks binary', () => {
    expect(receiverHint('Reach RS3', { kind: 'binary' })).toMatch(/MFi/);
    expect(receiverHint('reach-abc', { kind: 'text' })).toMatch(/TCP over Wi-Fi/);
  });

  it('stays quiet for NMEA or unknown devices', () => {
    expect(receiverHint('Reach RS3', { kind: 'nmea' })).toBeNull();
    expect(receiverHint('ArduSimple BLE', { kind: 'binary' })).toBeNull();
    expect(receiverHint(undefined, { kind: 'binary' })).toBeNull();
  });
});
