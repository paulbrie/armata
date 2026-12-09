import { describe, expect, it } from "vitest";
import type { FrameUnit } from "./frames";
import { IMPACT, LOOKS, lookOf, shotPoint, shotsAt } from "./projectiles";

const unit = (side: string, id: number, kind: string, x: number, y: number, targets: FrameUnit["targets"] = []): FrameUnit => ({ id, side, kind, x, y, health: 100, targets });
const CATEGORY: Record<string, string> = { tank: "veh", squad: "inf", howitzer: "sup", shorad: "sup", apache: "hel", jet: "air" };
const category = (kind: string) => CATEGORY[kind] ?? null;

describe("shots on the map", () => {
  it("look like their weapon: a rifle's burst, a gun's tracer, a shell's arc, a missile at what flies, rockets", () => {
    expect(lookOf("inf", false, 200)).toBe("bullets");
    expect(lookOf("veh", false, 500)).toBe("tracer");
    expect(lookOf("sup", false, 1200)).toBe("shell");
    expect(lookOf("sup", true, 800)).toBe("missile");
    expect(lookOf("hel", false, 400)).toBe("rocket");
    expect(lookOf("air", false, 600)).toBe("missile");
    // a rifle at a helicopter is still a rifle
    expect(lookOf("inf", true, 150)).toBe("bullets");
  });

  it("fly from the shooter to what it aims at, on the replay's clock, and the same each time", () => {
    const frame = { timeS: 100, units: [unit("blue", 1, "tank", 0, 0, [{ kind: "unit", side: "red", id: 2, x: 600, y: 0 }]), unit("red", 2, "tank", 600, 0)] };
    const flying = [100, 100.4, 100.8, 101.2, 101.6, 102, 102.4].flatMap((t) => shotsAt(frame, t, category));
    expect(flying.length).toBeGreaterThan(0);
    for (const shot of flying) {
      expect(shot).toMatchObject({ look: "tracer", from: [0, 0], to: [600, 0], side: "blue" });
      expect(shot.progress).toBeGreaterThanOrEqual(0);
      expect(shot.progress).toBeLessThanOrEqual(1 + IMPACT + 1e-9);
    }
    expect(shotsAt(frame, 101.3, category)).toEqual(shotsAt(frame, 101.3, category));
    // nobody aiming: nothing flies
    expect(shotsAt({ timeS: 100, units: [unit("blue", 1, "tank", 0, 0)] }, 100.5, category)).toEqual([]);
  });

  it("stretch a flight at a fast replay, to stay visible", () => {
    const frame = { timeS: 50, units: [unit("blue", 1, "squad", 0, 0, [{ kind: "ground", x: 100, y: 0 }])] };
    const at = (speed: number) => {
      const shots = [];
      for (let t = 50; t < 51; t += 0.01) shots.push(...shotsAt(frame, t, category, speed));
      return Math.max(...shots.map((shot) => shot.progress), 0);
    };
    // at 1× a burst flies 0.18 s; at 30× at least 0.22 s of the wall clock (6.6 s of battle): it's seen in flight
    expect(LOOKS.bullets.flightS).toBe(0.18);
    expect(at(30)).toBeLessThan(at(1));
  });

  it("arc a shell up the map, and run the others straight", () => {
    const shell = { look: "shell" as const, from: [0, 1000] as [number, number], to: [1000, 1000] as [number, number] };
    expect(shotPoint(shell, 0)).toMatchObject({ x: 0, y: 1000 });
    expect(shotPoint(shell, 1)).toMatchObject({ x: 1000, y: 1000 });
    expect(shotPoint(shell, 0.5).y).toBeLessThan(1000);
    const missile = { look: "missile" as const, from: [0, 0] as [number, number], to: [100, 0] as [number, number] };
    expect(shotPoint(missile, 0.5)).toEqual({ x: 50, y: 0, angle: 0 });
  });
});
