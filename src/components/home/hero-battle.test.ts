import { describe, expect, it } from "vitest";
import { FIELD } from "@/lib/lite/map";
import { createHeroBattle, easeCamera, HERO_DURATION, HERO_MIN_SPAN, heroFrame, heroTally, heroWinner, nextHeroSeed } from "@/components/home/hero-battle";

function playOut(seed: number) {
  const battle = createHeroBattle(seed);
  let shots = 0;
  while (!battle.world.over) {
    battle.advance();
    shots += battle.world.shots.length;
  }
  return { world: battle.world, shots };
}

describe("the home page's battle", () => {
  it("plays a whole battle in which both sides fight", () => {
    const { world, shots } = playOut(7);
    expect(world.time).toBeGreaterThan(0);
    expect(world.time).toBeLessThanOrEqual(HERO_DURATION + 1e-9);
    expect(shots).toBeGreaterThan(10);
    const tally = heroTally(world);
    expect(tally.start.blue).toBe(tally.start.red);
    expect(tally.left.blue + tally.left.red).toBeLessThan(tally.start.blue + tally.start.red);
  });

  it("is the same battle for the same map", () => {
    const one = playOut(103);
    const two = playOut(103);
    expect(heroTally(two.world)).toEqual(heroTally(one.world));
    expect(two.world.score).toEqual(one.world.score);
    expect(heroWinner(two.world)).toBe(heroWinner(one.world));
  });

  it("names the winner: more destroyed than lost, else the zones held longer", () => {
    const { world } = playOut(7);
    const { left, start } = heroTally(world);
    const lostBlue = start.blue - left.blue;
    const lostRed = start.red - left.red;
    const expected = lostBlue !== lostRed ? (lostRed > lostBlue ? "blue" : "red") : world.score.blue === world.score.red ? null : world.score.blue > world.score.red ? "blue" : "red";
    expect(heroWinner(world)).toBe(expected);
  });

  it("never picks the map just played", () => {
    const sameEveryTime = () => 0.5;
    const first = nextHeroSeed(sameEveryTime);
    let calls = 0;
    const thenAnother = () => (calls++ === 0 ? 0.5 : 0.25);
    expect(nextHeroSeed(thenAnother, first)).not.toBe(first);
  });

  it("frames every unit still standing, inside the field", () => {
    const battle = createHeroBattle(7);
    for (let i = 0; i < 200; i += 1) battle.advance();
    const frame = heroFrame(battle.world);
    expect(frame.span).toBeGreaterThanOrEqual(HERO_MIN_SPAN);
    expect(frame.span).toBeLessThanOrEqual(FIELD);
    expect(frame.x - frame.span / 2).toBeGreaterThanOrEqual(0);
    expect(frame.z + frame.span / 2).toBeLessThanOrEqual(FIELD);
    for (const unit of battle.world.units) {
      if (!unit.alive || unit.reserve) continue;
      expect(Math.abs(unit.x - frame.x)).toBeLessThanOrEqual(frame.span / 2);
      expect(Math.abs(unit.z - frame.z)).toBeLessThanOrEqual(frame.span / 2);
    }
    expect(easeCamera(frame, { x: 0, z: 0, span: 0 }, 1)).toEqual({ x: 0, z: 0, span: 0 });
    expect(easeCamera(frame, { x: 0, z: 0, span: 0 }, 0)).toEqual(frame);
  });
});
