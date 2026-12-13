import { describe, expect, it } from "vitest";
import { PlainViewSchema } from "@/schemas/armata/view";
import { LiteSaveSchema, type LiteSave } from "@/schemas/entities/lite";
import { toWireOrders } from "@/lib/armata/orders";
import { buildSituation } from "@/lib/armata/situation";
import { emptyMemory, lastLines } from "@/lib/armata/commanders/types";
import { paramCount } from "../brain";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "../defaults";
import { ARMATA_COMMANDER_NET, ARMOUR_SEEN_S, COMMANDER_FEATURES, SEEN_FORGET_S, ZONES } from "./commander-net";
import type { Threat } from "./kinds";
import { FakeArmata, fakeContext } from "./fake-armata.test-helper";
import { ARMATA_KINDS as KINDS } from "./kinds";
import { LITE_REPLY, LiteCommander, notesText } from "./live";
import { ARMATA_UNIT_NET } from "./unit-net";

const HIDDEN = 8;

/** A network that says only its output biases (tanh'd), whatever it sees. */
function biased(shape: { inputs: number; outputs: number }, biases: Record<number, number>): number[] {
  const params = new Array<number>(paramCount(HIDDEN, shape)).fill(0);
  const base = shape.inputs * HIDDEN;
  for (const [output, bias] of Object.entries(biases)) params[base + Number(output) * (HIDDEN + 1) + HIDDEN] = bias;
  return params;
}

/** A save whose units go where they're sent and whose commander sends every kind to the last zone (its left) and buys infantry. */
function save(overrides: Partial<LiteSave["config"]> = {}): LiteSave {
  const commander: Record<number, number> = {};
  KINDS.forEach((_, k) => (commander[k * (ZONES + 1) + 2] = 1));
  const buyBase = KINDS.length * (ZONES + 1);
  commander[buyBase + KINDS.indexOf("infantry")] = 1;
  commander[buyBase + KINDS.length] = 1;
  return LiteSaveSchema.parse({
    version: 6,
    config: { ...DEFAULT_CONFIG, sim: "armata", hidden: HIDDEN, duration: 120, ...overrides },
    rewards: DEFAULT_REWARDS,
    generation: 12,
    slots: [...KINDS.map(() => ({ kind: "reserve", params: biased(ARMATA_UNIT_NET, { 0: 1 }) })), { kind: "commander", params: biased(ARMATA_COMMANDER_NET, commander) }],
    history: [],
  });
}

/** The agent runner's part, a second at a time: the view, the commander's orders, what the game made of them. */
async function play(
  commander: LiteCommander,
  game: FakeArmata,
  seconds: number,
  instructions = [] as { id: number; text: string; fresh: boolean }[],
  /** before each second of the same battle (a new `play` is a new battle: a new context, a new seat) */
  each?: (second: number) => void,
) {
  const context = fakeContext();
  const decisions = [];
  let gesture = 0;
  for (let second = 0; second < seconds; second++) {
    each?.(second);
    const raw = game.view("blue");
    const plain = PlainViewSchema.parse(raw);
    const decision = await commander.decide({ context, situation: buildSituation(context, plain), memory: emptyMemory(), instructions, view: { plain, raw } });
    decisions.push(decision);
    const wire = toWireOrders(decision.orders, ++gesture);
    const stepped = await game.step(
      wire.map((order) => ({ player: "blue-1", order })),
      context.tickHz,
    );
    commander.settle(wire, { acks: stepped.acks.map((each) => each.ack), refused: [] });
  }
  return decisions;
}

describe("a save from /training as an agent's commander (#767)", () => {
  it("plays the seat every second as in training: buys, says ready, sends its units, and tells its orders", async () => {
    const game = new FakeArmata();
    const commander = new LiteCommander("T.12", save({ zones: "one" }));
    expect(commander.liveLines()).toEqual([]);
    const decisions = await play(commander, game, 40);
    const sent = game.sent.flatMap((step) => step.orders.map((each) => each.order.kind));
    expect(sent).toContain("confirm_purchase");
    expect(sent).toContain("ready");
    expect(sent).toContain("move");
    // never more than Armata takes a second
    for (const step of game.sent) expect(step.orders.length).toBeLessThanOrEqual(8);
    // its standing orders: each kind fielded, its zone and stance
    expect(decisions.at(-1)!.plan).toMatch(/infantry: the left zone, balanced/);
    expect(decisions.at(-1)!.plan).toMatch(/Bought so far: \d+ infantry/);
    // the live view's lines (the Army tab): the same zone and stance, its stance's value, fielded and bought
    const lines = commander.liveLines();
    expect(lines[0]).toMatch(/^infantry: the left zone, balanced \(stance -?\d\.\d\d\); \d+ fielded, \d+ bought$/);
    expect(lines).toContainEqual(expect.stringMatching(/^Destroyed \d+, lost \d+/));
    // its words, a line each: "m:ss tag: text" (#768 reads them back)
    const words = decisions.map((decision) => decision.rationale).filter(Boolean);
    expect(words.length).toBeGreaterThan(0);
    for (const line of words.join("\n").split("\n")) expect(line).toMatch(/^\d+:\d\d (zone|stance|buy|counter|resell): \S/);
  });

  it("splits a kind across the zones when its save trained that way", async () => {
    const decisions = await play(new LiteCommander("S.12", save({ zones: "split" })), new FakeArmata(), 40);
    expect(decisions.at(-1)!.plan).toMatch(/infantry: the left zone \(\d+%\)/);
  });

  it("starts anew for a new battle, answers a person that it can't read, and refuses lite's own simulator's saves", async () => {
    const commander = new LiteCommander("T.12", save());
    await play(commander, new FakeArmata(), 5);
    // another battle (a new context): a new seat, its first word again
    const again = await play(commander, new FakeArmata(), 5, [{ id: 1, text: "hold the bridge", fresh: true }]);
    expect(again[0]!.reply).toBe(LITE_REPLY);
    expect(again[0]!.plan).toBe("No units on the field yet. Units lost 0.");
    const tiny = { ...save(), version: 3 } as unknown as LiteSave;
    expect(() => new LiteCommander("old", tiny)).toThrow(/can't play Armata/);
  });

  it("tells the commander, for each zone, our fighting units near and our support near", async () => {
    const game = new FakeArmata([]);
    // at the crossroads: two tanks, an air defence vehicle and a supply truck; on the hill: air defence alone
    for (const [kind, at] of [
      ["us_m1_abrams_sep_v3_trophy", [888, 900]],
      ["us_m1_abrams_sep_v3_trophy", [900, 910]],
      ["us_stryker_m_shorad_gun_and_missile_air_defense_vehicle", [880, 890]],
      ["us_m977_hemtt_general_resupply", [870, 905]],
      ["us_stryker_m_shorad_gun_and_missile_air_defense_vehicle", [160, 220]],
    ] as [string, [number, number]][])
      game.spawn("blue", 0, kind, at);
    const commander = new LiteCommander("T.12", save({ zones: "one" }));
    // (the preparation: nobody moves yet)
    await play(commander, game, 6);
    const input = (commander as unknown as { seat: { commanderInput: Float32Array } }).seat.commanderInput;
    const near = Array.from({ length: ZONES }, (_, zone) => [
      Math.round(input[COMMANDER_FEATURES.indexOf(`zone ${zone + 1} fighting near` as (typeof COMMANDER_FEATURES)[number])]! * 5),
      Math.round(input[COMMANDER_FEATURES.indexOf(`zone ${zone + 1} support near` as (typeof COMMANDER_FEATURES)[number])]! * 5),
    ]);
    expect(near).toContainEqual([2, 2]);
    expect(near).toContainEqual([0, 1]);
  });

  it("tells the commander East's army as seen lately against ours, by class: remembered out of sight, forgotten after SEEN_FORGET_S", async () => {
    // three BMPs at the crossroads, seen by our tank beside them
    const game = new FakeArmata([
      { kind: "eastern_bmp_ifv_family_bmp_3", at: [888, 900] },
      { kind: "eastern_bmp_ifv_family_bmp_3", at: [890, 905] },
      { kind: "eastern_bmp_ifv_family_bmp_3", at: [895, 895] },
    ]);
    game.spawn("blue", 0, "us_m1_abrams_sep_v3_trophy", [900, 910]);
    const commander = new LiteCommander("T.12", save({ zones: "one" }));
    const input = () => (commander as unknown as { seat: { commanderInput: Float32Array } }).seat.commanderInput;
    const seen = (threat: Threat) => Math.round(input()[COMMANDER_FEATURES.indexOf(`${threat}: theirs seen lately − ours`)]! * 5);
    // nothing to buy with: our army stays the one tank
    game.credits = 0;
    const read: Record<number, { transport: number; tank: number }> = {};
    // one battle: at 6 s what it saw; then East's IFVs out of our sight (beyond 800 m of any of ours)
    await play(commander, game, 6 + 30 + SEEN_FORGET_S + 10, [], (second) => {
      if ([6, 36, 6 + 30 + SEEN_FORGET_S + 9].includes(second)) read[second] = { transport: seen("transport"), tank: seen("tank") };
      if (second === 6) for (const unit of game.units.filter((each) => each.side === "red")) [unit.x, unit.y] = [100, 1790];
    });
    // three IFVs shown, none of ours; a tank of ours, none of theirs
    expect(read[6]).toEqual({ transport: 3, tank: -1 });
    // out of sight 30 s: still counted
    expect(read[36]!.transport).toBe(3);
    // out of sight past SEEN_FORGET_S: forgotten
    expect(read[6 + 30 + SEEN_FORGET_S + 9]!.transport).toBe(0);
  });

  it("tells the commander where East's armour is: its tanks seen near each zone in the last ARMOUR_SEEN_S", async () => {
    // an enemy tank at the crossroads, seen by ours beside it
    const game = new FakeArmata([{ kind: "us_m1_abrams_sep_v3_trophy", at: [888, 900] }]);
    game.spawn("blue", 0, "us_m1_abrams_sep_v3_trophy", [900, 910]);
    game.credits = 0;
    const commander = new LiteCommander("T.12", save({ zones: "one" }));
    const input = () => (commander as unknown as { seat: { commanderInput: Float32Array } }).seat.commanderInput;
    const armour = () =>
      Array.from({ length: ZONES }, (_, zone) => Math.round(input()[COMMANDER_FEATURES.indexOf(`zone ${zone + 1} East's armour near` as (typeof COMMANDER_FEATURES)[number])]! * 5));
    const read: Record<number, number[]> = {};
    await play(commander, game, 6 + ARMOUR_SEEN_S + 15, [], (second) => {
      if (second === 6 || second === 6 + 20 || second === 6 + ARMOUR_SEEN_S + 14) read[second] = armour();
      // then out of our sight (beyond 800 m of ours)
      if (second === 6) for (const unit of game.units.filter((each) => each.side === "red")) [unit.x, unit.y] = [100, 1790];
    });
    // the crossroads' zone only
    expect(read[6]!.reduce((sum, value) => sum + value, 0)).toBe(1);
    expect(read[6]).toContain(1);
    // where it was last seen, a while
    expect(read[26]).toEqual(read[6]);
    // past ARMOUR_SEEN_S: nowhere known
    expect(read[6 + ARMOUR_SEEN_S + 14]).toEqual([0, 0, 0]);
  });

  it("keeps the newest whole lines that fit", () => {
    expect(lastLines(["a\nbb", "ccc"], 7)).toBe("bb\nccc");
    expect(lastLines(["a\nbb", "ccc"], 3)).toBe("ccc");
    expect(lastLines([], 10)).toBe("");
    const note = { timeS: 65, lines: [{ tag: "stance" as const, kind: "tank" as const, text: "Tanks now attacking", reasons: ["we hold the middle zone", "East has 2"] }] };
    expect(notesText([note], 4000)).toBe("1:05 stance: Tanks now attacking because we hold the middle zone; East has 2");
  });
});
