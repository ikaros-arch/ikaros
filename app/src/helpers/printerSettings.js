/**
 * Per-device printer settings and how they resolve into one print job.
 *
 * Pure: the store holds the settings, this decides what they mean. The two
 * hardware workarounds encoded here are invisible until a label comes out wrong
 * (or not at all) — see ikaros-niim plan.md "Troubleshooting":
 *  - the B31 has no print-task mapping upstream, so auto-detection returns
 *    null and printing fails with "No print task detected"; `B1` is the
 *    validated fallback (what the M2_H detects to, and upstream's own
 *    suggestion for unrecognised models);
 *  - the B31 (203 dpi) and M2_H (300 dpi) must both be given the physical label
 *    size, or the same bitmap prints at two different widths.
 */

/** Physical label stock the Keros bags use; matches the companion's defaults. */
export const PRINTER_DEFAULTS = Object.freeze({
  printTask: 'B1',
  labelWidthMm: 50,
  labelHeightMm: 30,
});

/** What the store persists. `byModel` keys are niimbluelib model names (B31, M2_H). */
export const EMPTY_PRINTER_SETTINGS = Object.freeze({
  printTask: null,
  labelWidthMm: null,
  labelHeightMm: null,
  density: null,
  byModel: {},
});

/** Ignore anything that isn't a positive finite number rather than trust it. */
const positive = (value) => {
  const n = typeof value === 'string' ? Number.parseFloat(value) : value;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Print tasks that the B31/M2_H reject or misprint with; never resolve to these. */
const KNOWN_BAD_TASKS = new Set(['B21_V1', 'D11_V1']);

/**
 * Merge stored settings into the options for one print.
 *
 * Precedence per field: the per-model override, then the generic override,
 * then (for the print task) what the printer reports, then the default.
 *
 * @param {Partial<typeof EMPTY_PRINTER_SETTINGS>|null|undefined} settings
 * @param {{ model?: string|null, detectedTask?: string|null }} [printer]
 * @returns {{ printTask: string, labelWidthMm: number, labelHeightMm: number, density?: number }}
 */
export function resolvePrintSettings(settings, { model, detectedTask } = {}) {
  const generic = settings ?? {};
  const perModel = (model && generic.byModel?.[model]) || {};
  const pick = (key) => perModel[key] ?? generic[key] ?? null;

  const storedTask = pick('printTask');
  const detected = detectedTask && !KNOWN_BAD_TASKS.has(detectedTask) ? detectedTask : null;
  const printTask = storedTask || detected || PRINTER_DEFAULTS.printTask;

  const density = positive(pick('density'));
  return {
    printTask,
    labelWidthMm: positive(pick('labelWidthMm')) ?? PRINTER_DEFAULTS.labelWidthMm,
    labelHeightMm: positive(pick('labelHeightMm')) ?? PRINTER_DEFAULTS.labelHeightMm,
    // Left out entirely when unset so the library applies the model's own default.
    ...(density ? { density } : {}),
  };
}

/**
 * Return a new settings object with one field changed, generically or for one
 * model. `null`/`''` clears the override.
 *
 * @param {Partial<typeof EMPTY_PRINTER_SETTINGS>|null|undefined} settings
 * @param {'printTask'|'labelWidthMm'|'labelHeightMm'|'density'} key
 * @param {string|number|null} value
 * @param {string|null} [model]
 */
export function withPrinterSetting(settings, key, value, model = null) {
  const base = { ...EMPTY_PRINTER_SETTINGS, ...(settings ?? {}) };
  const cleaned = value === '' ? null : value;
  if (!model) return { ...base, [key]: cleaned };
  const current = base.byModel?.[model] ?? {};
  return { ...base, byModel: { ...base.byModel, [model]: { ...current, [key]: cleaned } } };
}
