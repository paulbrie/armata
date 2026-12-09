/**
 * A knob's maths (#733, the training's Rewards and Settings): where a value sits on its arc (a share from 0 to 1, along a
 * linear or a logarithmic scale), the value a share stands for (snapped to its step, or to two significant digits on a
 * log scale), a keyboard step, the range a reward's knob spans and how its value reads. Pure.
 */

export interface KnobScale {
  min: number;
  max: number;
  /** a logarithmic scale (min and max above 0): each turn multiplies */
  log?: boolean;
  /** a linear scale's step (none: three significant digits) */
  step?: number;
}

const clamp01 = (share: number) => Math.min(1, Math.max(0, share));

/** `value` to three significant digits (or two), without float noise ("0.30000000000000004" → 0.3). */
export function significant(value: number, digits = 3): number {
  if (value === 0 || !Number.isFinite(value)) return value;
  return Number(value.toPrecision(digits));
}

/** Where `value` sits on the knob's arc: 0 at its min, 1 at its max (beyond: clamped). */
export function shareOf(value: number, scale: KnobScale): number {
  if (scale.log) {
    const lo = Math.log(scale.min);
    return clamp01((Math.log(Math.max(value, scale.min)) - lo) / (Math.log(scale.max) - lo));
  }
  return clamp01((value - scale.min) / (scale.max - scale.min || 1));
}

/** The value a share of the arc stands for, snapped. */
export function valueAt(share: number, scale: KnobScale): number {
  const s = clamp01(share);
  if (scale.log) return significant(Math.exp(Math.log(scale.min) + s * (Math.log(scale.max) - Math.log(scale.min))), 2);
  const raw = scale.min + s * (scale.max - scale.min);
  if (!scale.step) return significant(raw);
  const snapped = Math.round((raw - scale.min) / scale.step) * scale.step + scale.min;
  return significant(Math.min(scale.max, Math.max(scale.min, snapped)), 6);
}

/** The value `steps` notches on (a keyboard's arrow: one; Page Up: ten), within the scale. */
export function stepBy(value: number, scale: KnobScale, steps: number): number {
  if (scale.log) return valueAt(shareOf(value, scale) + steps / 40, scale);
  const step = scale.step ?? (scale.max - scale.min) / 100;
  return valueAt(shareOf(value + steps * step, scale), scale);
}

/** A round number at least `value` (1, 2, 2.5, 5 × a power of ten). */
export function niceCeil(value: number): number {
  if (value <= 0) return 0;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * power >= value - 1e-12) return significant(m * power, 6);
  return 10 * power;
}

/**
 * A reward weight's knob: around zero (a reward can turn into a penalty), wide enough for four times its default and
 * for the value it has now; its step a hundredth of the span.
 */
export function rewardScale(defaultValue: number, value: number): KnobScale {
  const span = niceCeil(Math.max(Math.abs(defaultValue) * 4, Math.abs(value) * 1.25, 0.1));
  return { min: -span, max: span, step: significant(span / 100) };
}

/** A value as a knob shows it: up to three significant digits, thousands grouped. */
export function knobLabel(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = significant(value);
  return Math.abs(rounded) >= 1000 ? Math.round(rounded).toLocaleString("en-US") : String(rounded);
}
