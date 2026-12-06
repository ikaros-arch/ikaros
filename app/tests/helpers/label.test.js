/**
 * Tests for the label layout shared by the Bag, Find and Object forms.
 *
 * This fails physically rather than loudly: a label whose context code has been
 * silently ellipsized away, or whose date is off by one, still prints perfectly
 * happily — it's only wrong once it's stuck to a bag in the apothiki. So the
 * invariants are pinned here rather than eyeballed in the preview.
 */
import { describe, it, expect } from 'vitest';
import {
  asText,
  bagItemWording,
  formatAsuLabel,
  siteCodeFor,
  formatLabelDate,
  labelRows,
  layoutLabel,
  missingLabelFields,
  labelWarnings,
  labelFieldList,
  requiredLabelFields,
} from '../../src/helpers/label';

/**
 * Deterministic stand-in for ctx.measureText — every glyph 0.6em wide, as in a
 * monospace face. Proportions don't match a real font, but everything under
 * test (fitting, sharing, shrinking, truncating) is about relative widths, and
 * a fake keeps these tests off the canvas.
 */
const measure = (text, fontPx) => text.length * fontPx * 0.6;

/** A realistic Keros bag, matching the fields NewBag collects. */
const BAG = {
  siteCode: 'D26',
  trench: 'T12',
  contextLabel: 'C.1234',
  asuLabel: '⚹ 2',
  itemNumber: '42',
  itemPrefix: 'Bag',
  category: 'Pottery',
  initials: 'HRI',
  dateCollected: '2026-09-17',
};

const SIZE = { widthPx: 384, heightPx: 240, paddingPx: 8, gapPx: 12 };
const INNER = { left: SIZE.paddingPx, right: SIZE.widthPx - SIZE.paddingPx };

const layout = (fields = {}, options = {}) =>
  layoutLabel({ ...BAG, ...fields }, measure, { ...SIZE, ...options });

describe('formatLabelDate', () => {
  it('formats an ISO date the way the preview does', () => {
    expect(formatLabelDate('2026-09-17')).toBe('17/Sep/2026');
  });

  it('does not shift the day west of Greenwich', () => {
    // The trap this exists to avoid: new Date('2026-01-01') is UTC midnight,
    // which is 31/Dec/2025 in any negative-offset zone. A bag collected on the
    // 1st must never print as the previous day.
    expect(formatLabelDate('2026-01-01')).toBe('01/Jan/2026');
    expect(formatLabelDate('2026-12-31')).toBe('31/Dec/2026');
  });

  it('accepts a full timestamp, not just a bare date', () => {
    expect(formatLabelDate('2026-09-17T00:00:00Z')).toBe('17/Sep/2026');
  });

  it('passes unparseable input through rather than guessing', () => {
    // Printing the raw value is recoverable; printing a wrong date is not.
    for (const junk of ['', 'not a date', '17/09/2026', '2026-13-01', '2026-00-09']) {
      expect(formatLabelDate(junk)).toBe(junk);
    }
  });

  it('survives null and undefined', () => {
    expect(formatLabelDate(null)).toBe('');
    expect(formatLabelDate(undefined)).toBe('');
  });
});

describe('missingLabelFields', () => {
  it('reports nothing for a complete bag', () => {
    expect(missingLabelFields(BAG)).toEqual([]);
  });

  it('treats blank and whitespace-only values as missing', () => {
    expect(missingLabelFields({ ...BAG, trench: '', category: '   ' }).sort()).toEqual(['category', 'trench']);
  });

  it('treats initials as optional — not every actor has them', () => {
    expect(missingLabelFields({ ...BAG, initials: undefined })).toEqual([]);
  });

  it('lists every required field for an empty object', () => {
    expect(missingLabelFields({})).toHaveLength(5);
  });

  it('does not demand provenance from records that carry none', () => {
    // Otherwise an object could never be printed: its form has no trench/ASU
    // fields at all, so they would be permanently "missing".
    const object = { itemNumber: '7', category: 'Metal', dateCollected: '2026-09-17', withProvenance: false };
    expect(missingLabelFields(object)).toEqual([]);
    expect(requiredLabelFields(object)).not.toContain('trench');
    // Derived from the trench's area, so a record with no trench has none.
    expect(requiredLabelFields(object)).not.toContain('siteCode');
    expect(requiredLabelFields({ withProvenance: true })).toContain('trench');
    expect(requiredLabelFields({ withProvenance: true })).toContain('siteCode');
  });
});

describe('labelRows', () => {
  it('matches the order shown in the preview', () => {
    expect(labelRows(BAG)).toEqual([
      { kind: 'pair', left: 'D26', right: 'T12' },
      { kind: 'pair', left: 'C.1234', right: '⚹ 2' },
      { kind: 'full', text: 'Bag 42' },
      { kind: 'pair', left: 'HRI', right: '17/Sep/2026' },
    ]);
  });

  it('uses the prefix the module asks for', () => {
    // Bags print "Bag 42", small finds print "SF 42". Same layout otherwise.
    expect(labelRows({ ...BAG, itemPrefix: 'SF' })[2]).toEqual({ kind: 'full', text: 'SF 42' });
    expect(labelRows({ ...BAG, itemPrefix: undefined })[2].text).toBe('Bag 42');
  });

  it('drops the trench/ASU row for records with no excavation context', () => {
    // NewObject collects only category, identifier and date — it has no trench
    // or ASU to print, which is why its copied-in preview referenced getters
    // that were never defined.
    const rows = labelRows({ ...BAG, withProvenance: false });
    expect(rows).toEqual([
      { kind: 'pair', left: '', right: '' },
      { kind: 'full', text: 'Bag 42' },
      { kind: 'pair', left: 'HRI', right: '17/Sep/2026' },
    ]);
  });

  it('leaves missing initials blank rather than printing "undefined"', () => {
    expect(labelRows({ ...BAG, initials: undefined })[3]).toEqual({
      kind: 'pair',
      left: '',
      right: '17/Sep/2026',
    });
  });
});

describe('siteCodeFor', () => {
  it('maps Dhaskalio to D and everything else to K, with the season year', () => {
    expect(siteCodeFor('Dhaskalio', '2026-09-17')).toBe('D26');
    expect(siteCodeFor('Dhask', '2026-09-17')).toBe('D26');
    expect(siteCodeFor('Kavos', '2026-09-17')).toBe('K26');
    expect(siteCodeFor('Keros, Polygon 4', '2018-09-11')).toBe('K18');
  });

  it('matches the area name case-insensitively and anywhere in the string', () => {
    // The caller passes the area's identifier and title joined, so the marker
    // can sit in either.
    expect(siteCodeFor('DHASKALIO', '2026-09-17')).toBe('D26');
    expect(siteCodeFor('D26 Dhaskalio trench survey', '2026-09-17')).toBe('D26');
  });

  it('takes the year from the record, not from today', () => {
    // A reprint of a 2026 bag must still say D26 in a later season.
    expect(siteCodeFor('Dhaskalio', '2027-04-02')).toBe('D27');
    expect(siteCodeFor('Dhaskalio', '1999-01-01')).toBe('D99');
  });

  it('returns nothing when either input is unknown, rather than guessing', () => {
    // An unresolved area is not the same as "not Dhaskalio", and a wrong site
    // code on a physical bag is worse than one the preview flags as missing.
    expect(siteCodeFor('', '2026-09-17')).toBe('');
    expect(siteCodeFor(null, '2026-09-17')).toBe('');
    expect(siteCodeFor('Dhaskalio', '')).toBe('');
    expect(siteCodeFor('Dhaskalio', 'not a date')).toBe('');
    expect(siteCodeFor('Dhaskalio', null)).toBe('');
  });

  it('accepts a full timestamp', () => {
    expect(siteCodeFor('Dhaskalio', '2026-09-17T08:30:00Z')).toBe('D26');
  });
});

describe('formatAsuLabel', () => {
  it('prints the marker and the ASU number alone', () => {
    // Row 2 already shows the context on the left, so the right-hand side must
    // not repeat it: "4   ⚹ 2", never "4   ⚹ 4*2".
    expect(formatAsuLabel('⚹ 4*2')).toBe('⚹ 2');
    expect(formatAsuLabel('4*2')).toBe('⚹ 2');
  });

  it('is idempotent on data that is already correct', () => {
    // api.list_context_asu defines asu_label as '⚹ ' || asu.identifier, so a
    // plain identifier arrives already in the wanted shape.
    expect(formatAsuLabel('⚹ 2')).toBe('⚹ 2');
    expect(formatAsuLabel(formatAsuLabel('⚹ 4*2'))).toBe('⚹ 2');
  });

  it('keeps whatever marker the data used', () => {
    // The SQL view uses ⚹ and the wiki writes ∗. Substituting one for the other
    // risks a glyph the label font cannot print, so preserve what we are given.
    expect(formatAsuLabel('∗ 4*2')).toBe('∗ 2');
    expect(formatAsuLabel('* 5')).toBe('* 5');
  });

  it('supplies a marker when the data has none', () => {
    expect(formatAsuLabel('2')).toBe('⚹ 2');
    expect(formatAsuLabel(2)).toBe('⚹ 2');
  });

  it('handles empty and marker-only values without inventing a number', () => {
    expect(formatAsuLabel('')).toBe('');
    expect(formatAsuLabel(null)).toBe('');
    expect(formatAsuLabel(undefined)).toBe('');
    expect(formatAsuLabel('⚹')).toBe('⚹');
  });

  it('copes with a non-numeric ASU identifier', () => {
    expect(formatAsuLabel('⚹ 4*2b')).toBe('⚹ 2b');
  });
});

describe('bagItemWording', () => {
  it('uses the wiki wording for bulk-find bags', () => {
    // "Pot bag 245", not "Pottery bag 245" — Bulk Finds.md.
    expect(bagItemWording('Pottery')).toEqual({ itemPrefix: 'Pot bag', itemSuffix: '' });
    expect(bagItemWording('Obsidian')).toEqual({ itemPrefix: 'Obsidian bag', itemSuffix: '' });
    expect(bagItemWording('Animal bone')).toEqual({ itemPrefix: 'Bone bag', itemSuffix: '' });
  });

  it('prints samples as "Sample <n> <type>"', () => {
    // The wiki's field is "Sample number & type": "Sample 245 flotation".
    expect(bagItemWording('Flotation')).toEqual({ itemPrefix: 'Sample', itemSuffix: 'Flotation' });
    expect(bagItemWording('Radiocarbon')).toEqual({ itemPrefix: 'Sample', itemSuffix: 'Radiocarbon' });
  });

  it('falls back to "<Label> bag" for categories not spelled out in the wiki', () => {
    // Visible in the preview rather than silently wrong; the real vocabulary
    // lives in the database, so this list can never be exhaustive here.
    expect(bagItemWording('Fish')).toEqual({ itemPrefix: 'Fish bag', itemSuffix: '' });
    expect(bagItemWording('')).toEqual({ itemPrefix: 'Bag', itemSuffix: '' });
    expect(bagItemWording(undefined)).toEqual({ itemPrefix: 'Bag', itemSuffix: '' });
  });

  it('is case-insensitive about the vocabulary label', () => {
    expect(bagItemWording('POTTERY').itemPrefix).toBe('Pot bag');
  });
});

describe('numeric field values', () => {
  it('treats numbers as present, not missing', () => {
    // Bag numbers and context labels arrive from PostgREST as numerics. A
    // strict string check reported a fully filled-in bag as "no value for:
    // itemNumber, contextLabel" while the canvas rendered them fine.
    const numeric = { ...BAG, itemNumber: 42, contextLabel: 4 };
    expect(missingLabelFields(numeric)).toEqual([]);
  });

  it('renders numbers as text in the rows', () => {
    const rows = labelRows({ ...BAG, itemNumber: 42, contextLabel: 4 });
    expect(rows[1].left).toBe('4');
    expect(rows[2].text).toBe('Bag 42');
  });

  it('asText normalises the awkward values', () => {
    expect(asText(0)).toBe('0');
    expect(asText(null)).toBe('');
    expect(asText(undefined)).toBe('');
    expect(asText('  x  ')).toBe('x');
  });
});

describe('QR block', () => {
  const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const withQr = (extra = {}, opts = {}) => layout({ qrData: UUID, ...extra }, opts);

  it('reserves no space when there is nothing to encode', () => {
    expect(layout().qr).toBe(null);
    expect(layout({ qrData: '' }).qr).toBe(null);
    expect(layout({ qrData: null }).qr).toBe(null);
  });

  it('sits beside every row except the first', () => {
    // Row 1 (site code / trench) stays full width so it reads across a room.
    const l = withQr();
    const rowCentres = [...new Set(l.texts.map((t) => t.y))].sort((a, b) => a - b);
    expect(l.qr.y).toBeGreaterThan(rowCentres[0]);
    expect(l.qr.y + l.qr.size).toBeLessThanOrEqual(SIZE.heightPx - SIZE.paddingPx + 1);
  });

  it('is square and stays inside the padding box', () => {
    const l = withQr();
    expect(l.qr.x + l.qr.size).toBeLessThanOrEqual(SIZE.widthPx - SIZE.paddingPx);
    expect(l.qr.x).toBeGreaterThanOrEqual(SIZE.paddingPx);
  });

  it('narrows the rows beside it but not the first row', () => {
    const without = layout();
    const withIt = withQr();
    const rightmost = (l, index) => {
      const row = l.texts.filter((t) => t.y === [...new Set(l.texts.map((x) => x.y))].sort((a, b) => a - b)[index]);
      return Math.max(...row.map((t) => (t.align === 'right' ? t.x : t.x + measure(t.text, t.fontPx))));
    };
    expect(rightmost(withIt, 0)).toBe(rightmost(without, 0));
    expect(rightmost(withIt, 1)).toBeLessThan(rightmost(without, 1));
  });

  it('never overlaps the text column', () => {
    const l = withQr();
    for (const t of l.texts) {
      const width = measure(t.text, t.fontPx);
      const end = t.align === 'right' ? t.x : t.x + width;
      const overlapsVertically = t.y > l.qr.y && t.y < l.qr.y + l.qr.size;
      if (overlapsVertically && l.qr.side === 'right') {
        expect(end).toBeLessThanOrEqual(l.qr.x);
      }
    }
  });

  it('honours the side option', () => {
    expect(withQr({}, { qrSide: 'left' }).qr.side).toBe('left');
    expect(withQr({}, { qrSide: 'left' }).qr.x).toBe(SIZE.paddingPx);
    expect(withQr({}, { qrSide: 'right' }).qr.side).toBe('right');
  });

  it('is dropped rather than printed too small to scan', () => {
    // A code below the minimum is worse than none: it takes width from the text
    // and still fails at the scanner.
    expect(withQr({}, { qrMaxFraction: 0.05 }).qr).toBe(null);
    expect(withQr({}, { qrMaxFraction: 0 }).qr).toBe(null);
  });

  it('gives the width back to the rows when dropped', () => {
    const dropped = withQr({}, { qrMaxFraction: 0 });
    const none = layout();
    expect(dropped.qr).toBe(null);
    expect(dropped.texts.map((t) => t.x)).toEqual(none.texts.map((t) => t.x));
  });

  it('carries the data through for the painter to encode', () => {
    expect(withQr().qr.data).toBe(UUID);
  });
});

describe('splitItemRow', () => {
  it('puts the type and the number on separate rows', () => {
    const rows = labelRows({ ...BAG, itemPrefix: 'Pot bag' }, { splitItemRow: true });
    expect(rows[2]).toEqual({ kind: 'full', text: 'Pot bag' });
    expect(rows[3]).toEqual({ kind: 'full', text: '42' });
  });

  it('keeps a sample type with the number', () => {
    const rows = labelRows({ ...BAG, itemPrefix: 'Sample', itemSuffix: 'Flotation' }, { splitItemRow: true });
    expect(rows[2].text).toBe('Sample');
    expect(rows[3].text).toBe('42 Flotation');
  });

  it('adds a row, so every row gets shorter', () => {
    const one = layoutLabel(BAG, measure, SIZE);
    const two = layoutLabel(BAG, measure, { ...SIZE, splitItemRow: true });
    expect(new Set(two.texts.map((t) => t.y)).size).toBe(new Set(one.texts.map((t) => t.y)).size + 1);
  });
});

describe('layoutLabel', () => {
  it('places every field: three left/right pairs plus the bag line', () => {
    expect(layout().texts).toHaveLength(7);
  });

  it('lays out a provenance-free label in three rows', () => {
    const three = layout({ withProvenance: false });
    const centres = [...new Set(three.texts.map((t) => t.y))];
    expect(centres).toHaveLength(3);
    // Fewer rows means taller rows, so the text gets bigger rather than
    // leaving a third of the label blank.
    expect(Math.max(...three.texts.map((t) => t.fontPx))).toBeGreaterThan(
      Math.max(...layout().texts.map((t) => t.fontPx))
    );
  });

  it('draws nothing outside the padding box', () => {
    for (const placed of layout().texts) {
      const width = measure(placed.text, placed.fontPx);
      const start = placed.align === 'right' ? placed.x - width : placed.x;
      expect(start).toBeGreaterThanOrEqual(INNER.left - 0.01);
      expect(start + width).toBeLessThanOrEqual(INNER.right + 0.01);
    }
  });

  it('anchors right-hand fields to the right margin', () => {
    // The preview uses space-between; trench, ASU and date must hang off the
    // right edge rather than trailing the left-hand field.
    for (const placed of layout().texts.filter((t) => t.align === 'right')) {
      expect(placed.x).toBe(INNER.right);
    }
  });

  it('never lets the two halves of a row collide', () => {
    const hostile = layout({ contextLabel: 'C.1234 (upper fill, east baulk)', asuLabel: '⚹ 56/57/58' });
    const [left, right] = hostile.texts.slice(2, 4);
    const leftEnd = left.x + measure(left.text, left.fontPx);
    const rightStart = right.x - measure(right.text, right.fontPx);
    expect(rightStart - leftEnd).toBeGreaterThanOrEqual(SIZE.gapPx - 0.01);
  });

  it('keeps rows evenly spaced and non-overlapping', () => {
    // maxFontPx raised out of the way so the row-height cap is what separates
    // the rows — with the default 48px cap this would pass either way.
    const spaced = layout({}, { maxFontPx: 500 });
    const centres = [...new Set(spaced.texts.map((t) => t.y))];
    const tallest = Math.max(...spaced.texts.map((t) => t.fontPx));
    expect(centres).toHaveLength(4);
    for (let i = 1; i < centres.length; i++) {
      expect(centres[i] - centres[i - 1]).toBeGreaterThan(tallest);
    }
  });

  it('gives both halves of a row one font size', () => {
    const texts = layout().texts;
    expect(texts[0].fontPx).toBe(texts[1].fontPx);
    expect(texts[5].fontPx).toBe(texts[6].fontPx);
  });

  it('shrinks only the row that needs it', () => {
    // Per-row sizing is the point: a verbose context description mustn't shrink
    // the bag number, which is the field read across a finds room.
    const normal = layout();
    const verbose = layout({ contextLabel: 'C.1234 upper fill of the eastern robber trench' });
    const bagLine = (l) => l.texts.find((t) => t.text.startsWith('Bag '));

    expect(verbose.texts[2].fontPx).toBeLessThan(normal.texts[2].fontPx);
    expect(bagLine(verbose).fontPx).toBe(bagLine(normal).fontPx);
  });

  it('caps the font by row height, not just maxFontPx', () => {
    const rowHeight = (SIZE.heightPx - 2 * SIZE.paddingPx) / 4;
    for (const placed of layout({ siteCode: 'D', trench: 'T' }, { maxFontPx: 500 }).texts) {
      expect(placed.fontPx).toBeLessThan(rowHeight);
    }
  });

  it('lets the longer field give up the space, not the shorter one', () => {
    // A proportional split would truncate "D26" to nothing beside a long trench
    // name. The trench here is long enough that the pair doesn't fit even at the
    // minimum font, which is the only case where the split actually applies.
    const lopsided = layout({ trench: 'Trench 12, '.repeat(20) });
    const [code, trench] = lopsided.texts;
    expect(code.text).toBe('D26');
    expect(code.truncated).toBe(false);
    expect(trench.truncated).toBe(true);
  });

  it('ellipsizes rather than shrinking to illegibility', () => {
    const overlong = layout({ itemSuffix: 'Pottery '.repeat(40) }, { minFontPx: 10 });
    const bagLine = overlong.texts.find((t) => t.text.startsWith('Bag '));

    expect(bagLine.fontPx).toBe(10);
    expect(bagLine.text.endsWith('…')).toBe(true);
    expect(measure(bagLine.text, bagLine.fontPx)).toBeLessThanOrEqual(INNER.right - INNER.left + 0.01);
    expect(overlong.truncated).toBe(true);
  });

  it('reports no truncation for a label that fits', () => {
    const fitted = layout();
    expect(fitted.truncated).toBe(false);
    expect(fitted.texts.every((t) => !t.truncated)).toBe(true);
  });
});

describe('crate labels', () => {
  const CRATE_UUID = '9b2f4c1a-5d6e-4f70-8a9b-0c1d2e3f4a5b';
  const CRATE = {
    kind: 'crate',
    itemNumber: '0001',
    projectText: 'Keros Project 2025-29',
    year: 2026,
    title: 'Pottery',
    qrData: CRATE_UUID,
  };
  const crateLayout = (fields = {}, options = {}) =>
    layoutLabel({ ...CRATE, ...fields }, measure, { ...SIZE, ...options });
  const fontOf = (l, text) => l.texts.find((t) => t.text === text)?.fontPx;

  it('prints project and year, then the bare number, then the title', () => {
    expect(labelRows(CRATE)).toEqual([
      { kind: 'pair', left: 'Keros Project 2025-29', right: '2026' },
      { kind: 'full', text: '0001' },
      { kind: 'full', text: 'Pottery' },
    ]);
  });

  it('never prints bag fields on a crate, even if some are passed in', () => {
    const texts = crateLayout({ ...BAG, ...CRATE }).texts.map((t) => t.text).join(' ');
    for (const bagValue of ['D26', 'T12', 'C.1234', 'HRI', 'Bag']) {
      expect(texts).not.toContain(bagValue);
    }
  });

  it('drops a blank title, and the number gets the height back', () => {
    const withTitle = crateLayout();
    const without = crateLayout({ title: '  ' });
    expect(labelRows({ ...CRATE, title: '' })).toHaveLength(2);
    // Checked against each other, not a constant: with the title the number is
    // capped by a shorter row, so a larger font proves the height went to it.
    expect(fontOf(without, '0001')).toBeGreaterThan(fontOf(withTitle, '0001'));
  });

  it('keeps the number full size when a long project title has to shrink', () => {
    const long = crateLayout({ projectText: 'Inter-University Research Project on Amorgos and Keros' });
    expect(fontOf(long, '0001')).toBe(fontOf(crateLayout(), '0001'));
    const projectFont = long.texts.find((t) => t.align === 'left' && t.y === long.texts[0].y).fontPx;
    expect(projectFont).toBeLessThan(fontOf(long, '0001'));
  });

  it('puts the QR beside the number and title, not the project row', () => {
    const l = crateLayout();
    const projectRowY = l.texts[0].y;
    expect(l.qr.data).toBe(CRATE_UUID);
    expect(l.qr.y).toBeGreaterThan(projectRowY);
    const numberText = l.texts.find((t) => t.text === '0001');
    expect(numberText.x + measure(numberText.text, numberText.fontPx)).toBeLessThanOrEqual(l.qr.x);
  });

  it('needs number, project and year — not the title, and none of the bag fields', () => {
    expect(missingLabelFields(CRATE)).toEqual([]);
    expect(missingLabelFields({ ...CRATE, title: '' })).toEqual([]);
    expect(missingLabelFields({ kind: 'crate', itemNumber: '0001' })).toEqual(['projectText', 'year']);
    expect(requiredLabelFields(CRATE)).not.toContain('dateCollected');
  });
});

describe('labelWarnings — context and ASU are expected, not required', () => {
  it('lets a surface find without context or ASU print, with a warning', () => {
    const surface = { ...BAG, contextLabel: '', asuLabel: null };
    expect(missingLabelFields(surface)).toEqual([]);
    expect(labelWarnings(surface)).toEqual(['contextLabel', 'asuLabel']);
  });

  it('warns about each one on its own', () => {
    expect(labelWarnings({ ...BAG, asuLabel: '' })).toEqual(['asuLabel']);
    expect(labelWarnings(BAG)).toEqual([]);
  });

  it('still requires the trench and site code', () => {
    expect(missingLabelFields({ ...BAG, trench: '', siteCode: '' }).sort()).toEqual(['siteCode', 'trench']);
  });

  it('does not warn for labels that carry no provenance, or for crates', () => {
    expect(labelWarnings({ withProvenance: false })).toEqual([]);
    expect(labelWarnings({ kind: 'crate' })).toEqual([]);
  });

  it('names fields the way a user would read them', () => {
    expect(labelFieldList(['contextLabel', 'asuLabel'])).toBe('context and ASU');
    expect(labelFieldList(['itemNumber', 'trench', 'asuLabel'])).toBe('number, trench and ASU');
    expect(labelFieldList(['year'])).toBe('year');
  });
});
