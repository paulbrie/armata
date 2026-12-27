/** Keep the first denial and one aggregate per minute, independent of caller and URL. */
export function denialCounter(report: (count: number) => void) {
  let count = 0;
  return function first(): boolean {
    if (++count > 1) return false;
    setTimeout(() => {
      const suppressed = count - 1;
      count = 0;
      if (suppressed) report(suppressed);
    }, 60_000).unref();
    return true;
  };
}
