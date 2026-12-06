/**
 * The raw viewer's pure helpers: what they aggregate is what the user reads
 * when a receiver connects but produces no fixes.
 */
import { describe, it, expect } from 'vitest';
import { channelKinds, channelTotals, formatRawExport, visibleLineEnds } from '../../src/gps/rawView';
import { toHex } from '../../src/gps/sniff';

const GGA = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47\r\n';

describe('channelTotals / channelKinds', () => {
  const raw = [
    { at: '1', channel: 'a111', text: String.fromCharCode(0xd3, 0x00, 0x05, 1, 2, 3, 4, 5, 9, 9, 9) },
    { at: '2', channel: '0003', text: GGA },
    { at: '3', channel: '0003', text: GGA },
    { at: '4', text: 'no channel' },
  ];

  it('sums bytes per channel, filing untagged entries under ?', () => {
    expect(channelTotals(raw)).toEqual({ a111: 11, '0003': GGA.length * 2, '?': 10 });
  });

  it('judges each channel on its own bytes, so NMEA on one is not masked by binary on another', () => {
    const kinds = channelKinds(raw);
    expect(kinds['0003'].kind).toBe('nmea');
    expect(kinds.a111.kind).not.toBe('nmea');
    expect(kinds['?'].kind).toBe('text');
  });

  it('only looks at the tail of a long channel', () => {
    const noise = { channel: 'x', text: String.fromCharCode(0x80).repeat(2000) };
    const kinds = channelKinds([noise, { channel: 'x', text: GGA.repeat(20) }], 1024);
    expect(kinds.x.kind).toBe('nmea');
  });
});

describe('visibleLineEnds / formatRawExport', () => {
  it('shows CR and LF as symbols and keeps the line break after LF', () => {
    expect(visibleLineEnds('a\r\nb')).toBe('a␍␊\nb');
  });

  it('exports a header, the log, then entries, in hex when asked', () => {
    const out = formatRawExport({
      sourceId: 'ble', status: 'connected', fixes: { RS3: {} },
      log: ['BLE: chose RS3'],
      raw: [{ at: '12:00:00.000', channel: 'a111', text: 'AB' }],
      hex: true, toHex,
    });
    expect(out.split('\n')).toEqual([
      '# source=ble status=connected antennas=RS3',
      'BLE: chose RS3',
      '',
      '12:00:00.000 [a111] 41 42',
    ]);
    expect(formatRawExport({ status: 'disconnected', fixes: {}, log: [], raw: [], hex: false, toHex })).toBe('# source=- status=disconnected antennas=none\n');
  });
});
