/**
 * #872, the hero's count rolls like an odometer: one wheel per digit, each a strip of 0–9 (and a 0 again, so a 9 rolls
 * on into the 0 above it) that turns only forward. A wheel's position is a number in [0, 10): its digit, and between
 * two digits while it turns. Pure: the component draws the positions, frame by frame.
 */

/** the opening count-up, from zero (about 2 s: over before the visitor reads past it) */
export const COUNT_UP_MS = 2_000;
/** a roll to a new total (the count read again, about once a minute) */
export const ROLL_MS = 1_200;
/** the most whole turns a wheel spins on top of reaching its digit */
const MAX_TURNS = 3;

/** n's digits, ones first (0: one wheel, at 0) */
export function digitsOf(n: number): number[] {
  const digits: number[] = [];
  let rest = Math.max(0, Math.floor(n));
  do {
    digits.push(rest % 10);
    rest = Math.floor(rest / 10);
  } while (rest > 0);
  return digits;
}

export interface WheelRoll {
  /** where the wheel is when the roll starts */
  from: number;
  /** how far it turns, forward, in digits (it ends on `from + distance`, modulo 10) */
  distance: number;
}

/**
 * How each wheel turns to show `to`, from the positions it has now (ones first; a wheel the number grows into starts at
 * 0). `delta` is how much the count grew: the wheels below its highest place spin whole turns more, the lower the more
 * (up to three), so a big change runs down the wheels as on a counter, and a small one only moves the digits it changes.
 */
export function planRoll(positions: readonly number[], to: number, delta: number): WheelRoll[] {
  const digits = digitsOf(to);
  const top = delta >= 1 ? Math.floor(Math.log10(delta)) : -1;
  return digits.map((digit, place) => {
    const from = wrap(positions[place] ?? 0);
    const turns = place < top ? Math.min(MAX_TURNS, top - place) : 0;
    return { from, distance: wrap(digit - from) + 10 * turns };
  });
}

/** where a wheel is at `progress` (0–1, already eased) through its roll */
export function wheelAt(roll: WheelRoll, progress: number): number {
  return progress >= 1 ? wrap(roll.from + roll.distance) : wrap(roll.from + roll.distance * progress);
}

/** fast at first, settling on the digit */
export function easeOut(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - (1 - clamped) ** 3;
}

/** a position into [0, 10) (and a whole digit rounded onto itself, so it ends exactly on it) */
function wrap(position: number): number {
  const rounded = Math.round(position);
  const value = Math.abs(position - rounded) < 1e-9 ? rounded : position;
  return ((value % 10) + 10) % 10;
}
