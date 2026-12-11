import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { $home, initialHomeState } from "@/store/subjects";
import { TrainingBattlesCount } from "./training-battles-count";

afterEach(() => $home.next(initialHomeState()));

describe("the hero's count of training battles", () => {
  it("holds its line with a dash until the number comes, then gives it whole to screen readers", () => {
    expect(renderToStaticMarkup(createElement(TrainingBattlesCount))).toContain(">—<");
    $home.getValue().trainingBattles = 1_234_567;
    const html = renderToStaticMarkup(createElement(TrainingBattlesCount));
    // #872: the wheels count up once the number is on screen; until then the dash stays, hidden from screen readers,
    // which read the number at once
    expect(html).toContain('<span aria-hidden="true">—</span>');
    expect(html).toContain('<span class="sr-only">1,234,567</span>');
    expect(html).toContain("training battles played");
  });
});
