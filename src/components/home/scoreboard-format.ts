/** #868: the scoreboard's numbers as it writes them. */

/**
 * A decision's time: "3.0 s", "107 ms", "0.42 ms", "4.2 µs" (#927: a tiny net's is a few millionths of a second; two
 * significant digits below a millisecond).
 */
export function decisionTime(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms >= 1) return `${Math.round(ms)} ms`;
  if (ms >= 0.01) return `${Number(ms.toPrecision(2))} ms`;
  const us = ms * 1000;
  if (us < 0.01) return "< 0.01 µs";
  return `${Number(us.toPrecision(2))} µs`;
}

/** "36 of 40" and its share, whole percent. */
export function share(wins: number, of: number): number {
  return of > 0 ? Math.round((100 * wins) / of) : 0;
}
