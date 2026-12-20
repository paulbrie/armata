import { describe, expect, it } from "vitest";
import { shouldReportDuelProgress } from "./duel-progress";

describe("duel progress", () => {
  it("reports the start and every completion in a small duel", () => {
    expect(shouldReportDuelProgress(0, 3, 0, 0)).toBe(true);
    for (let done = 1; done <= 3; done++) {
      expect(shouldReportDuelProgress(done, 3, done - 1, 0)).toBe(true);
    }
  });

  it("reports no more than 100 lines in a fast duel, including the start and finish", () => {
    const total = 9_900;
    const reported = [0];
    for (let done = 1; done <= total; done++) {
      if (shouldReportDuelProgress(done, total, reported.at(-1)!, 0)) reported.push(done);
    }
    expect(reported).toHaveLength(100);
    expect(reported[1]).toBe(100);
    expect(reported.at(-1)).toBe(total);
  });

  it("reports a completion after five minutes even when too few battles finished for a count update", () => {
    expect(shouldReportDuelProgress(101, 9_900, 100, 299_999)).toBe(false);
    expect(shouldReportDuelProgress(101, 9_900, 100, 300_000)).toBe(true);
    expect(shouldReportDuelProgress(102, 9_900, 101, 1)).toBe(false);
  });

  it("always reports the last completion, even just after an update", () => {
    expect(shouldReportDuelProgress(9_900, 9_900, 9_899, 1)).toBe(true);
  });
});
