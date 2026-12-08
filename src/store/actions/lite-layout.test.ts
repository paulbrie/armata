import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { $lite, initialLiteState } from "@/store/subjects";
import {
  dockAllLitePanels,
  dockLitePanel,
  floatLitePanel,
  LITE_LAYOUT_KEY,
  moveLitePanel,
  PANEL_MIN_W,
  raiseLitePanel,
  readLiteLayout,
  resizeLitePanel,
  setLiteLayoutDeps,
} from "@/store/actions/lite-layout";

let stored: Map<string, string>;

beforeEach(() => {
  $lite.next(initialLiteState());
  stored = new Map();
  setLiteLayoutDeps({
    storage: () => ({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) }),
    viewport: () => ({ width: 2560, height: 1440 }),
  });
});

afterEach(() => setLiteLayoutDeps(null));

const layout = () => $lite.getValue().layout;

describe("lite layout", () => {
  it("floats a card where it stood, on top, and keeps it in this browser", () => {
    floatLitePanel("battle", { x: 100, y: 200, width: 900, height: 700 });
    floatLitePanel("network", { x: 50, y: 900, width: 2400, height: 600.6 });
    expect(layout().battle).toEqual({ floating: true, x: 100, y: 200, w: 900, h: 700, z: 1 });
    // a full-width card floats half the window wide at most
    expect(layout().network).toMatchObject({ w: 1280, h: 601, z: 2 });
    raiseLitePanel("battle");
    expect(layout().battle!.z).toBe(3);
    expect(JSON.parse(stored.get(LITE_LAYOUT_KEY)!).battle.z).toBe(3);
  });

  it("drags and resizes a floating card, its title bar always within the window", () => {
    floatLitePanel("training", { x: 100, y: 100, width: 400, height: 500 });
    moveLitePanel("training", 1500, 300);
    expect(layout().training).toMatchObject({ x: 1500, y: 300 });
    // kept once the drag ends, not at every move
    expect(JSON.parse(stored.get(LITE_LAYOUT_KEY)!).training.x).toBe(100);
    moveLitePanel("training", 5000, -50, true);
    expect(layout().training).toMatchObject({ x: 2560 - 96, y: 0 });
    expect(JSON.parse(stored.get(LITE_LAYOUT_KEY)!).training.x).toBe(2560 - 96);
    resizeLitePanel("training", 100, 900);
    expect(layout().training).toMatchObject({ w: PANEL_MIN_W, h: 900 });
    // a docked card isn't moved
    moveLitePanel("rewards", 10, 10);
    expect(layout().rewards).toBeUndefined();
  });

  it("docks one card, or all of them", () => {
    floatLitePanel("battle", { x: 0, y: 0, width: 800, height: 600 });
    floatLitePanel("bridge", { x: 0, y: 0, width: 400, height: 300 });
    dockLitePanel("battle");
    expect(Object.keys(layout())).toEqual(["bridge"]);
    dockAllLitePanels();
    expect(layout()).toEqual({});
    expect(stored.get(LITE_LAYOUT_KEY)).toBe("{}");
  });

  it("reads this browser's layout back, leaving out what it can't read", () => {
    stored.set(
      LITE_LAYOUT_KEY,
      JSON.stringify({ battle: { x: 10, y: 20, w: 1000, h: 640, z: 4 }, nonsense: { x: 1 }, progress: "broken", rewards: { x: "a" } }),
    );
    readLiteLayout();
    expect(layout().battle).toEqual({ floating: true, x: 10, y: 20, w: 1000, h: 640, z: 4 });
    expect(layout().progress).toBeUndefined();
    expect(layout().rewards).toMatchObject({ floating: true, x: 80, y: 80 });
    stored.set(LITE_LAYOUT_KEY, "{not json");
    readLiteLayout();
    expect(layout()).toEqual({});
  });
});
