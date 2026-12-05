/** Battle time as m:ss. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** A game length in battle time, or a dash when the line doesn't say (lines from before it was kept). */
export const battleTime = (seconds: number | undefined) => (seconds === undefined ? "–" : clock(seconds));
