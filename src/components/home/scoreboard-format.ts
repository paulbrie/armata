/** #868: the scoreboard's numbers as it writes them. */

/** A decision's time: "0.0042 ms", "107 ms", "3.0 s" (two significant digits below a millisecond). */
export function decisionTime(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms >= 1) return `${Math.round(ms)} ms`;
  if (ms < 0.0001) return "< 0.0001 ms";
  return `${Number(ms.toPrecision(2))} ms`;
}

/** "36 of 40" and its share, whole percent. */
export function share(wins: number, of: number): number {
  return of > 0 ? Math.round((100 * wins) / of) : 0;
}
