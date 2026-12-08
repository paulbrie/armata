import { describe, expect, it } from "vitest";
import { HEIGHT_CELL, HEIGHT_POINTS, type LiteMap } from "./map";
import { VIEW_CELL, VIEW_CELLS, viewshed } from "./viewshed";

const cell = (x: number, z: number) => Math.floor(z / VIEW_CELL) * VIEW_CELLS + Math.floor(x / VIEW_CELL);

function heights(of: (x: number, z: number) => number): Float32Array {
  const out = new Float32Array(HEIGHT_POINTS * HEIGHT_POINTS);
  for (let j = 0; j < HEIGHT_POINTS; j += 1) for (let i = 0; i < HEIGHT_POINTS; i += 1) out[j * HEIGHT_POINTS + i] = of(i * HEIGHT_CELL, j * HEIGHT_CELL);
  return out;
}

const flat: LiteMap = { seed: 0, zones: [], buildings: [], heights: new Float32Array(0) };

describe("lite viewshed", () => {
  it("sees all around it on flat ground, out to its reach and no farther", () => {
    const out = new Uint8Array(VIEW_CELLS * VIEW_CELLS);
    viewshed(flat, 1000, 1000, 2.6, 500, out, 1);
    expect(out[cell(1000, 1000)]).toBe(1);
    expect(out[cell(1000, 1450)]).toBe(1);
    expect(out[cell(1450, 1000)]).toBe(1);
    expect(out[cell(1000, 1600)]).toBe(0);
  });

  it("doesn't see behind a hill, but sees a far slope rising above it", () => {
    // a ridge 30 m high at z 1200–1300, then flat, then a slope rising from z 1600
    const map: LiteMap = { ...flat, heights: heights((_, z) => (z >= 1200 && z <= 1300 ? 30 : z >= 1600 ? (z - 1600) * 0.5 : 0)) };
    const out = new Uint8Array(VIEW_CELLS * VIEW_CELLS);
    viewshed(map, 1000, 1000, 2.6, 2000, out, 1);
    expect(out[cell(1000, 1205)]).toBe(1); // the ridge's edge facing it (its flat top beyond is hidden from below)
    expect(out[cell(1000, 1400)]).toBe(0); // the dead ground behind it
    expect(out[cell(1000, 1900)]).toBe(1); // the far slope, high enough
  });

  it("doesn't see past a block, unless from above its roof", () => {
    const map: LiteMap = { ...flat, buildings: [{ x0: 950, z0: 1100, x1: 1050, z1: 1150, height: 15, base: 0 }] };
    const low = new Uint8Array(VIEW_CELLS * VIEW_CELLS);
    viewshed(map, 1000, 1000, 2.6, 1000, low, 1);
    expect(low[cell(1000, 1300)]).toBe(0);
    expect(low[cell(1200, 1000)]).toBe(1);
    // a helicopter 30 m over the ground
    const high = new Uint8Array(VIEW_CELLS * VIEW_CELLS);
    viewshed(map, 1000, 1000, 32, 1000, high, 2);
    expect(high[cell(1000, 1300)]).toBe(2);
  });
});
