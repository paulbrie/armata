import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { $home, initialHomeState } from "@/store/subjects";
import { TrainingBattlesCount } from "./training-battles-count";

afterEach(() => $home.next(initialHomeState()));

describe("the hero's count of training battles", () => {
  it("holds its line with a dash until the number comes, then shows it in full", () => {
    expect(renderToStaticMarkup(createElement(TrainingBattlesCount))).toContain(">—<");
    $home.getValue().trainingBattles = 1_234_567;
    const html = renderToStaticMarkup(createElement(TrainingBattlesCount));
    expect(html).toContain(">1,234,567<");
    expect(html).toContain("training battles played");
  });
});
