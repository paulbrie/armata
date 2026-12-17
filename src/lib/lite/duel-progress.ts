export function shouldReportDuelProgress(done: number, total: number, lastReportedDone: number, elapsedMs: number): boolean {
  // Leave one of the 100 lines for the start. Slow runs can report between these steps.
  const step = Math.ceil(total / 99);
  return done === 0 || done === total || done - lastReportedDone >= step || elapsedMs >= 5 * 60_000;
}
