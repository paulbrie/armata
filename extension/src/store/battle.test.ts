import { beforeEach, describe, expect, it } from "vitest";
import type { DecisionEntry, LiveState, LiveUnit } from "@/schemas/entities/agent";
import { LiveStateSchema } from "@/schemas/entities/agent";
import { agent, battle, decision } from "@/test/agents";
import { PlainViewSchema } from "@/schemas/armata/view";
import { rawSampleViews, sampleContext } from "@/lib/armata/fixtures";
import { LiveTracker } from "@/lib/armata/live";
import {
  activityOf,
  appendWorth,
  chainOf,
  destinationOf,
  fightStartS,
  lossBars,
  knownEntry,
  mapBounds,
  MAX_BARS,
  MAX_WORTH_POINTS,
  niceTicks,
  project,
  SCORE_FROM_START_S,
  scoreSeries,
  spendingBars,
  worthSeries,
  zoneOfUnit,
  type WorthPoint,
} from "./battle";
import { $commander, initialCommanderState } from "./subjects";
import { handleAgentSelected, handleFeedLoaded } from "./handlers";

const B1 = "11111111-1111-4111-8111-111111111111";
const B2 = "22222222-2222-4222-8222-222222222222";

const unit = (patch: Partial<LiveUnit> & { id: number }): LiveUnit => ({
  kind: "tank",
  name: "T-90M",
  category: "tank",
  at: [100, 100],
  health: 100,
  state: "idle",
  cost: 10,
  sinceS: 0,
  ...patch,
});

const zone = (id: string, at: [number, number] | undefined, patch: Partial<LiveState["objectives"][number]> = {}) => ({
  id,
  owner: null,
  capturing: null,
  progress: 0,
  contested: false,
  ours: 0,
  theirs: 0,
  ...(at ? { at, radius: 50 } : {}),
  ...patch,
});

/** A live state as a Claude agent writes it (no commander lines); `commander` lines: a network's. */
const live = (patch: Partial<LiveState> = {}): LiveState =>
  LiveStateSchema.parse({
    tick: 100,
    timeS: 100,
    phase: "battle",
    fightingS: 40,
    preparationRemainingS: null,
    scores: { us: 3, them: 1 },
    result: null,
    money: { credits: 120, incomePerMinute: 60, units: 0, cap: 20, pending: [], start: 80, spent: 0, received: 40 },
    bought: [],
    worth: { ours: 0, theirs: 0 },
    objectives: [],
    units: [],
    gone: [],
    enemies: [],
    contacts: 0,
    enemiesSeen: 0,
    orders: { sent: 0, admitted: 0, refused: 0, unsent: 0, unitsRefused: 0, reasons: [], byKind: [] },
    decisions: { count: 0, failed: 0, lastMs: null, meanMs: null, sinceS: null },
    commander: [],
    ...patch,
  });

const withSnapshot = (id: number, timeS: number, scores: { us: number; them: number } | null, phase = "battle", commander: DecisionEntry["commander"] = "claude"): DecisionEntry => ({
  ...decision(id, B1),
  commander,
  snapshot: { phase, timeS, credits: 0, ownUnits: 0, pending: 0, enemies: 0, contacts: 0, objectives: { us: 0, them: 0, neutral: 0 }, scores },
});

describe("the Battle tab's figures", () => {
  it("reads an order's destination", () => {
    expect(destinationOf("move → [980, 760]")).toEqual([980, 760]);
    expect(destinationOf("attack_move → [12.5, -3] (+2 queued)")).toEqual([12.5, -3]);
    expect(destinationOf("stop")).toBeNull();
    expect(destinationOf(undefined)).toBeNull();
  });

  it("puts a unit in the zone it stands in, else the zone nearest where it's sent (near enough), else nowhere", () => {
    const zones = [zone("bridge", [800, 300]), zone("hill", [160, 220]), zone("old", undefined)];
    expect(zoneOfUnit({ zone: "old", order: "move → [800, 300]" }, zones)).toBe("old");
    expect(zoneOfUnit({ order: "move → [790, 310]" }, zones)).toBe("bridge");
    // nearer the hill than the bridge, within 200 m of its edge
    expect(zoneOfUnit({ order: "move → [300, 250]" }, zones)).toBe("hill");
    // too far from any
    expect(zoneOfUnit({ order: "move → [1500, 1400]" }, zones)).toBeNull();
    expect(zoneOfUnit({}, zones)).toBeNull();
    // a state from before the zones' positions: only the zone it stands in
    expect(zoneOfUnit({ order: "move → [800, 300]" }, [zone("bridge", undefined)])).toBeNull();
  });

  it("tells what a unit does: withdrawing, then engaging (aiming at something), moving, holding", () => {
    expect(activityOf({ state: "moving", withdrawing: true, aiming: ["T-90M 41"] })).toBe("withdrawing");
    expect(activityOf({ state: "moving", aiming: ["a contact"] })).toBe("engaging");
    expect(activityOf({ state: "moving", order: "move → [1, 2]" })).toBe("moving");
    expect(activityOf({ state: "idle" })).toBe("holding");
  });

  it("groups our units into the chain of command: by name, the most first, linked to their zones, elsewhere last", () => {
    const state = live({
      objectives: [zone("bridge", [800, 300], { owner: "us", ours: 2 }), zone("hill", [160, 220], { owner: "them", contested: true, theirs: 1 })],
      units: [
        unit({ id: 3, zone: "bridge", state: "idle" }),
        unit({ id: 1, order: "move → [170, 230]", state: "moving" }),
        unit({ id: 2, aiming: ["BMP-3 7"], zone: "bridge" }),
        unit({ id: 9, name: "Rifle Squad", kind: "rifles", state: "idle" }),
      ],
    });
    const chain = chainOf(state);
    expect(chain.credits).toBe(120);
    expect(chain.groups).toEqual([
      {
        name: "T-90M",
        units: [
          { id: 1, activity: "moving" },
          { id: 2, activity: "engaging" },
          { id: 3, activity: "holding" },
        ],
        links: [
          { zone: "bridge", count: 2 },
          { zone: "hill", count: 1 },
        ],
      },
      { name: "Rifle Squad", units: [{ id: 9, activity: "holding" }], links: [{ zone: null, count: 1 }] },
    ]);
    expect(chain.zones.map((each) => [each.id, each.owner, each.contested])).toEqual([
      ["bridge", "us", false],
      ["hill", "them", true],
      [null, null, false],
    ]);
    expect(chain.more).toEqual({ kinds: 0, units: 0 });
    // no "elsewhere" when every unit has a zone
    expect(chainOf(live({ objectives: state.objectives, units: [unit({ id: 1, zone: "hill" })] })).zones.map((each) => each.id)).toEqual(["bridge", "hill"]);
  });

  it("folds the kinds past the most it shows", () => {
    const units = ["A", "B", "C"].flatMap((name, k) => Array.from({ length: 3 - k }, (_, i) => unit({ id: k * 10 + i, name })));
    const chain = chainOf(live({ units }), 2);
    expect(chain.groups.map((group) => [group.name, group.units.length])).toEqual([
      ["A", 3],
      ["B", 2],
    ]);
    expect(chain.more).toEqual({ kinds: 1, units: 1 });
  });

  it("draws the same chain for a Claude agent and a network agent (the commander's lines aren't read)", () => {
    const tracker = new LiveTracker(sampleContext());
    const view = structuredClone(rawSampleViews[1]);
    tracker.look(PlainViewSchema.parse(view), view);
    const claude = LiveStateSchema.parse(tracker.state());
    const network = LiveStateSchema.parse(tracker.state(["tanks: middle, attack", "infantry: left, survival"]));
    expect(claude.commander).toEqual([]);
    expect(chainOf(network)).toEqual(chainOf(claude));
    expect(mapBounds(network)).toEqual(mapBounds(claude));
    const chain = chainOf(claude);
    expect(chain.groups.reduce((sum, group) => sum + group.units.length, 0)).toBe(claude.units.length);
    expect(chain.zones.filter((each) => each.id !== null).map((each) => each.id)).toEqual(claude.objectives.map((each) => each.id));
  });

  it("frames the map: its size when known (and anything outside it), else everything known with a margin", () => {
    const zones = [zone("bridge", [800, 300])];
    expect(mapBounds(live({ map: { size: [2000, 1500], home: [1000, 1490], enemyHome: null }, objectives: zones }))).toEqual({ x0: 0, y0: 0, x1: 2000, y1: 1500 });
    expect(mapBounds(live({ map: { size: [2000, 1500], home: [1000, 1490], enemyHome: null }, units: [unit({ id: 1, at: [2100, 100] })] }))).toMatchObject({ x1: 2100 });
    // no map: the points, their zones' radius, a 10% margin
    const fitted = mapBounds(live({ objectives: zones, units: [unit({ id: 1, at: [100, 100] })], enemies: [{ id: 5, kind: "t", name: "T", category: null, cost: 5, at: [1100, 700], nearestM: 100 }] }))!;
    expect(fitted.x0).toBeCloseTo(50);
    expect(fitted.x1).toBeCloseTo(1150);
    expect(fitted.y0).toBeCloseTo(70);
    expect(fitted.y1).toBeCloseTo(730);
    // two units side by side: at least 300 m
    const close = mapBounds(live({ units: [unit({ id: 1, at: [500, 500] }), unit({ id: 2, at: [510, 500] })] }))!;
    expect(close.x1 - close.x0).toBe(300);
    expect(mapBounds(live())).toBeNull();
  });

  it("projects the map with one scale both ways, centred, its height to the map's shape", () => {
    const wide = project({ x0: 0, y0: 0, x1: 2000, y1: 1000 }, 356, 300, 8);
    expect(wide.k).toBeCloseTo(340 / 2000);
    expect(wide.height).toBe(Math.ceil(1000 * wide.k + 16));
    expect(wide.x(0)).toBeCloseTo(8);
    expect(wide.x(2000)).toBeCloseTo(348);
    expect(wide.y(1000) - wide.y(0)).toBeCloseTo(1000 * wide.k);
    const tall = project({ x0: 0, y0: 0, x1: 1000, y1: 2000 }, 356, 300, 8);
    expect(tall.height).toBe(300);
    expect(tall.k).toBeCloseTo(284 / 2000);
    // centred across
    expect(tall.x(500)).toBeCloseTo(178);
  });

  it("races the scores over the fighting: the snapshots, then the live score, from 0–0", () => {
    const decisions = [withSnapshot(1, 50, { us: 0, them: 0 }, "preparation"), withSnapshot(2, 75, { us: 1, them: 0 }), withSnapshot(3, 90, { us: 2, them: 1 }), withSnapshot(4, 95, null)];
    const state = live({ timeS: 100, fightingS: 40, scores: { us: 3, them: 1 } });
    expect(fightStartS(state, decisions)).toBe(60);
    expect(scoreSeries(decisions, state)).toEqual([
      { s: 0, us: 0, them: 0 },
      { s: 15, us: 1, them: 0 },
      { s: 30, us: 2, them: 1 },
      { s: 40, us: 3, them: 1 },
    ]);
    // without a live state: from the first decision made fighting
    expect(fightStartS(null, decisions)).toBe(75);
    expect(scoreSeries(decisions, null)).toEqual([
      { s: 0, us: 1, them: 0 },
      { s: 15, us: 2, them: 1 },
    ]);
    // before the fighting: nothing
    expect(scoreSeries([decisions[0]!], live({ phase: "preparation", fightingS: 0 }))).toEqual([]);
  });

  it("starts the race at 0–0 only when the decisions reach back to the fighting's start (none made up after a gap)", () => {
    // a long battle's latest decisions only (the oldest dropped), or a panel opened mid-battle: from the first kept
    const late = [withSnapshot(7, 900, { us: 120, them: 80 }), withSnapshot(8, 930, { us: 125, them: 82 })];
    const state = live({ timeS: 960, fightingS: 900, scores: { us: 130, them: 85 } });
    expect(scoreSeries(late, state)).toEqual([
      { s: 840, us: 120, them: 80 },
      { s: 870, us: 125, them: 82 },
      { s: 900, us: 130, them: 85 },
    ]);
    // a first score soon after the start (no decision kept from the preparation): still from 0–0
    const early = [withSnapshot(2, 60 + SCORE_FROM_START_S - 10, { us: 1, them: 0 })];
    expect(scoreSeries(early, live({ timeS: 100, fightingS: 40, scores: { us: 2, them: 0 } }))[0]).toEqual({ s: 0, us: 0, them: 0 });
    // early in the fighting, no decision with scores yet: the live score alone, from 0–0
    expect(scoreSeries([], live({ timeS: 80, fightingS: 20, scores: { us: 1, them: 0 } }))).toEqual([
      { s: 0, us: 0, them: 0 },
      { s: 20, us: 1, them: 0 },
    ]);
  });

  it("races a network agent's scores the same way (its decisions carry the same snapshots)", () => {
    const state = live({ timeS: 100, fightingS: 40, scores: { us: 3, them: 1 }, commander: ["tanks: middle, attack"] });
    const claude = [withSnapshot(2, 75, { us: 1, them: 0 }), withSnapshot(3, 90, { us: 2, them: 1 })];
    const network = [withSnapshot(2, 75, { us: 1, them: 0 }, "battle", "lite"), withSnapshot(3, 90, { us: 2, them: 1 }, "battle", "lite")];
    expect(scoreSeries(network, state)).toEqual(scoreSeries(claude, live({ timeS: 100, fightingS: 40, scores: { us: 3, them: 1 } })));
  });

  it("keeps the armies' worth over time: a point per new state, thinned past the cap, from the preparation's last", () => {
    let history: WorthPoint[] = [];
    history = appendWorth(history, live({ phase: "preparation", timeS: 10, fightingS: 0, worth: { ours: 100, theirs: 0 } }), "t1");
    history = appendWorth(history, live({ phase: "preparation", timeS: 20, fightingS: 0, worth: { ours: 300, theirs: 0 } }), "t2");
    const same = appendWorth(history, live({ timeS: 20 }), "t2");
    expect(same).toBe(history);
    expect(appendWorth(history, null, null)).toBe(history);
    history = appendWorth(history, live({ timeS: 62, fightingS: 2, worth: { ours: 300, theirs: 150 } }), "t3");
    history = appendWorth(history, live({ timeS: 64, fightingS: 4, worth: { ours: 250, theirs: 200 } }), "t4");
    expect(history.map((point) => point.at)).toEqual(["t1", "t2", "t3", "t4"]);
    expect(worthSeries(history)).toEqual([
      { s: 0, us: 300, them: 0 },
      { s: 2, us: 300, them: 150 },
      { s: 4, us: 250, them: 200 },
    ]);

    let long: WorthPoint[] = [];
    for (let i = 0; i <= MAX_WORTH_POINTS; i++) long = appendWorth(long, live({ timeS: 60 + i * 2, fightingS: i * 2 }), `t${i}`);
    expect(long.length).toBeLessThanOrEqual(MAX_WORTH_POINTS);
    expect(long[0]!.at).toBe("t0");
    expect(long.at(-1)!.at).toBe(`t${MAX_WORTH_POINTS}`);
    // the newest half whole
    expect(long.slice(-10).map((point) => point.fightingS)).toEqual(Array.from({ length: 10 }, (_, i) => (MAX_WORTH_POINTS - 9 + i) * 2));
  });

  it("sums what was spent by kind and what was lost by name, folding the rest", () => {
    const bought = Array.from({ length: MAX_BARS + 2 }, (_, i) => ({ kind: `k${i}`, name: `Kind ${i}`, count: 1, credits: 100 - i }));
    const bars = spendingBars(live({ bought }));
    expect(bars).toHaveLength(MAX_BARS);
    expect(bars[0]).toEqual({ label: "Kind 0", value: 100, count: 1 });
    expect(bars.at(-1)).toEqual({ label: "3 more kinds", value: 95 + 94 + 93, count: 3 });
    const gone: LiveState["gone"] = [
      { id: 1, name: "T-90M", cost: 30, atS: 10, how: "lost" },
      { id: 2, name: "T-90M", cost: 30, atS: 20, how: "lost" },
      { id: 3, name: "Scouts", cost: 5, atS: 30, how: "lost" },
      { id: 4, name: "Su-25", cost: 50, atS: 40, how: "left" },
    ];
    expect(lossBars(live({ gone }))).toEqual([
      { label: "T-90M", value: 60, count: 2 },
      { label: "Scouts", value: 5, count: 1 },
    ]);
  });

  it("rounds the axes' ticks", () => {
    expect(niceTicks(10)).toEqual([0, 5, 10]);
    expect(niceTicks(1234)).toEqual([0, 500, 1000, 1500]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
});

describe("the worth history in the store", () => {
  beforeEach(() => {
    $commander.next(initialCommanderState());
    handleAgentSelected(agent().id);
  });

  const feed = (battleId: string, state: LiveState | null, liveAt: string | null) => ({ agent: agent(), battle: battle(battleId), decisions: [], messages: [], live: state, liveAt });

  it("adds a point per new state, none for the same one, and starts again with another battle", () => {
    handleFeedLoaded(feed(B1, live({ timeS: 62, fightingS: 2, worth: { ours: 100, theirs: 50 } }), "2026-12-10T00:00:02.000Z"));
    handleFeedLoaded(feed(B1, live({ timeS: 62, fightingS: 2, worth: { ours: 100, theirs: 50 } }), "2026-12-10T00:00:02.000Z"));
    handleFeedLoaded(feed(B1, live({ timeS: 64, fightingS: 4, worth: { ours: 90, theirs: 60 } }), "2026-12-10T00:00:04.000Z"));
    expect($commander.getValue().worth.map((point) => [point.fightingS, point.ours, point.theirs])).toEqual([
      [2, 100, 50],
      [4, 90, 60],
    ]);
    // a poll without a state keeps the history
    handleFeedLoaded(feed(B1, null, null));
    expect($commander.getValue().worth).toHaveLength(2);
    handleFeedLoaded(feed(B2, live({ timeS: 10, phase: "preparation", fightingS: 0 }), "2026-12-10T00:10:00.000Z"));
    expect($commander.getValue().worth.map((point) => point.at)).toEqual(["2026-12-10T00:10:00.000Z"]);
    handleAgentSelected(null);
    expect($commander.getValue().worth).toEqual([]);
  });

  it("leaves out an entry the briefing didn't give (the context's [0, 0]), from the map and its bounds", () => {
    expect(knownEntry([0, 0])).toBeNull();
    expect(knownEntry(null)).toBeNull();
    expect(knownEntry([967, 1792])).toEqual([967, 1792]);
  });
});
