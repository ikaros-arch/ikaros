/**
 * The settings decide whether a label prints at all (print task) and at what
 * size (mm). Both failure modes were seen on real hardware, so each precedence
 * rule gets a test.
 */
import { describe, it, expect } from 'vitest';
import {
  EMPTY_PRINTER_SETTINGS,
  PRINTER_DEFAULTS,
  resolvePrintSettings,
  withPrinterSetting,
} from '../../src/helpers/printerSettings';

describe('resolvePrintSettings', () => {
  it('falls back to the validated defaults with no settings and no detection', () => {
    expect(resolvePrintSettings(null, {})).toEqual({
      printTask: PRINTER_DEFAULTS.printTask,
      labelWidthMm: PRINTER_DEFAULTS.labelWidthMm,
      labelHeightMm: PRINTER_DEFAULTS.labelHeightMm,
    });
    expect(resolvePrintSettings(undefined)).not.toHaveProperty('density');
  });

  // The B31 has no upstream mapping: detection is null and B1 is the fallback.
  it('uses the printer-reported task when there is no override', () => {
    expect(resolvePrintSettings(EMPTY_PRINTER_SETTINGS, { model: 'M2_H', detectedTask: 'B1' }).printTask).toBe('B1');
    expect(resolvePrintSettings(EMPTY_PRINTER_SETTINGS, { model: 'B31', detectedTask: null }).printTask).toBe('B1');
  });

  it('lets a stored task override detection, per model before generic', () => {
    const settings = {
      ...EMPTY_PRINTER_SETTINGS,
      printTask: 'D110M_V4',
      byModel: { B31: { printTask: 'B1' } },
    };
    expect(resolvePrintSettings(settings, { model: 'B31', detectedTask: 'X' }).printTask).toBe('B1');
    expect(resolvePrintSettings(settings, { model: 'M2_H', detectedTask: 'X' }).printTask).toBe('D110M_V4');
  });

  // B21_V1 retracts without printing and D11_V1 prints multiple copies on both
  // printers (2026-07-05), so a printer reporting one of them must not win.
  it('never resolves to a known-bad detected task', () => {
    expect(resolvePrintSettings(null, { detectedTask: 'B21_V1' }).printTask).toBe('B1');
    expect(resolvePrintSettings(null, { detectedTask: 'D11_V1' }).printTask).toBe('B1');
  });

  it('resolves label mm per model, then generic, then default', () => {
    const settings = {
      ...EMPTY_PRINTER_SETTINGS,
      labelWidthMm: 40,
      byModel: { M2_H: { labelWidthMm: 60, labelHeightMm: 40 } },
    };
    expect(resolvePrintSettings(settings, { model: 'M2_H' })).toMatchObject({ labelWidthMm: 60, labelHeightMm: 40 });
    expect(resolvePrintSettings(settings, { model: 'B31' })).toMatchObject({ labelWidthMm: 40, labelHeightMm: 30 });
  });

  it('ignores mm and density values that are not positive numbers', () => {
    const settings = { ...EMPTY_PRINTER_SETTINGS, labelWidthMm: 'abc', labelHeightMm: -5, density: 0 };
    const resolved = resolvePrintSettings(settings);
    expect(resolved.labelWidthMm).toBe(PRINTER_DEFAULTS.labelWidthMm);
    expect(resolved.labelHeightMm).toBe(PRINTER_DEFAULTS.labelHeightMm);
    expect(resolved).not.toHaveProperty('density');
  });

  it('accepts numeric strings from text inputs', () => {
    expect(resolvePrintSettings({ labelWidthMm: '58', density: '4' })).toMatchObject({ labelWidthMm: 58, density: 4 });
  });
});

describe('withPrinterSetting', () => {
  it('sets a generic field without touching the rest', () => {
    const next = withPrinterSetting(EMPTY_PRINTER_SETTINGS, 'printTask', 'B1');
    expect(next.printTask).toBe('B1');
    expect(next.byModel).toEqual({});
    expect(EMPTY_PRINTER_SETTINGS.printTask).toBeNull(); // not mutated
  });

  it('sets a per-model field, creating the model entry as needed', () => {
    const one = withPrinterSetting(null, 'labelWidthMm', 60, 'M2_H');
    const two = withPrinterSetting(one, 'density', 5, 'M2_H');
    expect(two.byModel.M2_H).toEqual({ labelWidthMm: 60, density: 5 });
  });

  it('treats an empty string as clearing the override', () => {
    const set = withPrinterSetting(null, 'printTask', 'B1', 'B31');
    expect(withPrinterSetting(set, 'printTask', '', 'B31').byModel.B31.printTask).toBeNull();
  });
});
