import { describe, expect, it } from "vitest";
import { fitFrame, MARGIN, MIN_HEIGHT, MIN_WIDTH, movedFrame, readFrame, resizedFrame } from "./frame";

const screen = { width: 1440, height: 900 };

describe("the panel's frame (#918)", () => {
  it("moves anywhere, but stays in the window", () => {
    const start = { x: 1000, y: 300, width: 380, height: 500 };
    expect(movedFrame(start, -600, -100, screen)).toEqual({ x: 400, y: 200, width: 380, height: 500 });
    // past an edge: held at the margin
    expect(movedFrame(start, 900, 900, screen)).toEqual({ x: 1440 - MARGIN - 380, y: 900 - MARGIN - 500, width: 380, height: 500 });
    expect(movedFrame(start, -5000, -5000, screen)).toMatchObject({ x: MARGIN, y: MARGIN });
  });

  it("resizes from its corner, its top-left staying, between the minimum and the window's edge", () => {
    const start = { x: 100, y: 100, width: 380, height: 500 };
    expect(resizedFrame(start, 220, 150, screen)).toEqual({ x: 100, y: 100, width: 600, height: 650 });
    expect(resizedFrame(start, -1000, -1000, screen)).toEqual({ x: 100, y: 100, width: MIN_WIDTH, height: MIN_HEIGHT });
    expect(resizedFrame(start, 5000, 5000, screen)).toEqual({ x: 100, y: 100, width: 1440 - MARGIN - 100, height: 900 - MARGIN - 100 });
  });

  it("fits a frame kept from a bigger window back in", () => {
    expect(fitFrame({ x: 1800, y: 1000, width: 2000, height: 1200 }, { width: 800, height: 600 })).toEqual({
      x: MARGIN,
      y: MARGIN,
      width: 800 - 2 * MARGIN,
      height: 600 - 2 * MARGIN,
    });
    // a window smaller than the minimum: as big as it allows
    expect(fitFrame({ x: 0, y: 0, width: 380, height: 500 }, { width: 250, height: 200 })).toEqual({ x: MARGIN, y: MARGIN, width: 234, height: 184 });
  });

  it("reads only a frame of numbers", () => {
    expect(readFrame({ x: 1, y: 2, width: 300, height: 400 })).toEqual({ x: 1, y: 2, width: 300, height: 400 });
    expect(readFrame({ x: 1, y: 2, width: 0, height: 400 })).toBeNull();
    expect(readFrame({ x: Number.NaN, y: 2, width: 300, height: 400 })).toBeNull();
    expect(readFrame(null)).toBeNull();
  });
});
