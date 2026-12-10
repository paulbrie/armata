import { forward } from "../brain";
import { ARMATA_KINDS as KINDS, THREATS, type ArmataKind, type Threat } from "./kinds";
import { BUY_BASE, COMMANDER_FEATURES, COUNTER_OUT, RESELL_OUT, ZONES, ZONE_NAMES, armyShares, type KindOrder } from "./commander-net";

/**
 * #733, the commander's decisions in words, worked out from its network, deterministically (no language model):
 *
 * 1. What it decided: each change since its last word (a kind sent to another zone, its stance moved into another
 *    band, a purchase ordered: the game may still refuse it, a resale), from the orders it gave; a kind is told whole
 *    the first time it's fielded (every kind it fields at the fighting's first word).
 * 2. Why: the inputs that drove it. Each group of its inputs (East near a zone, its credits, the jets it has seen…) is
 *    taken out in turn (set to 0, "none"), the network run again, and the decision's margin measured: the groups whose
 *    absence weakens it most are its reasons (occlusion: a few dozen runs of a network of microseconds).
 * 3. How sure: the margin itself (a zone's lead over the next, a stance's strength): narrowly, or clearly.
 *
 * The same networks, inputs and outputs always give the same words. Reasons are what is there (a group at 0 can't
 * be taken out): "East has 4 near the middle zone", never "because we have none".
 */

export type NoteTag = "zone" | "stance" | "buy" | "counter" | "resell";

export interface CommanderLine {
  tag: NoteTag;
  /** the kind it's about */
  kind: ArmataKind;
  text: string;
  /** the inputs that drove it, strongest first (none: nothing stood out) */
  reasons: string[];
}

export interface CommanderNote {
  /** seconds of fighting */
  timeS: number;
  lines: CommanderLine[];
}

export const KIND_WORDS: Record<ArmataKind, string> = {
  infantry: "infantry",
  tank: "tanks",
  helicopter: "helicopters",
  transport: "Bradleys",
  artillery: "artillery",
  airDefense: "air defence",
  supply: "supply trucks",
  aircraft: "jets",
};
const KIND_ONE: Record<ArmataKind, string> = {
  infantry: "a rifle squad",
  tank: "a tank",
  helicopter: "a helicopter",
  transport: "a Bradley",
  artillery: "an artillery piece",
  airDefense: "an air-defence vehicle",
  supply: "a supply truck",
  aircraft: "a jet",
};
const THREAT_WORDS: Record<Threat, string> = {
  infantry: "infantry",
  tank: "armour",
  transport: "IFVs",
  helicopter: "helicopters",
  aircraft: "jets",
  artillery: "artillery",
  airDefense: "air defence",
};

const at = (name: (typeof COMMANDER_FEATURES)[number]) => COMMANDER_FEATURES.indexOf(name);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const count = (value: number, per: number) => Math.round(value * per);
const thousands = (value: number) => Math.round(value).toLocaleString("en-US");

/** A group of the commander's inputs taken out together, and how it reads now (null: nothing to say, it's 0). */
interface Group {
  indices: number[];
  phrase: (input: ArrayLike<number>, zoneName: (zone: number) => string) => string | null;
}

const zoneAt = (zone: number, offset: number) => 7 + zone * 8 + offset;

const GROUPS: Group[] = [
  { indices: [at("credits")], phrase: (x) => (x[at("credits")]! > 0 ? `${thousands(x[at("credits")]! * 1000)} credits in hand` : null) },
  { indices: [at("army of the cap")], phrase: (x) => (x[at("army of the cap")]! > 0 ? `the army at ${Math.round(x[at("army of the cap")]! * 100)} % of the cap` : null) },
  { indices: [at("on the way")], phrase: (x) => (x[at("on the way")]! > 0 ? `${count(x[at("on the way")]!, 5)} purchases on their way` : null) },
  {
    indices: [at("time"), at("preparation")],
    phrase: (x) => (x[at("preparation")]! > 0 ? "still preparing" : x[at("time")]! > 0 ? `${Math.round(x[at("time")]! * 100)} % of the battle gone` : null),
  },
  ...Array.from({ length: ZONES }, (_, zone): Group[] => [
    {
      indices: [zoneAt(zone, 5)],
      phrase: (x, name) => (x[zoneAt(zone, 5)]! > 0 ? `East has ${count(x[zoneAt(zone, 5)]!, 5)} near the ${name(zone)} zone` : null),
    },
    {
      indices: [zoneAt(zone, 3), zoneAt(zone, 4)],
      phrase: (x, name) => {
        const ours = count(x[zoneAt(zone, 3)]! + x[zoneAt(zone, 4)]!, 5);
        return ours > 0 ? `we have ${ours} near the ${name(zone)} zone` : null;
      },
    },
    {
      indices: [zoneAt(zone, 1), zoneAt(zone, 2)],
      phrase: (x, name) => {
        const owner = x[zoneAt(zone, 1)]!;
        const taking = x[zoneAt(zone, 2)]!;
        if (taking > 0) return `we're taking the ${name(zone)} zone`;
        if (taking < 0) return `East is taking the ${name(zone)} zone`;
        return owner > 0 ? `we hold the ${name(zone)} zone` : owner < 0 ? `East holds the ${name(zone)} zone` : null;
      },
    },
  ]).flat(),
  ...KINDS.map(
    (kind): Group => ({
      indices: [at(`ours: ${kind}`)],
      phrase: (x) => (x[at(`ours: ${kind}`)]! > 0 ? `we field ${count(x[at(`ours: ${kind}`)]!, 5)} ${KIND_WORDS[kind]}` : null),
    }),
  ),
  ...THREATS.map(
    (threat): Group => ({
      indices: [at(`theirs: ${threat}`), at(`theirs: ${threat} worth`)],
      phrase: (x) =>
        x[at(`theirs: ${threat}`)]! > 0
          ? `East shows ${count(x[at(`theirs: ${threat}`)]!, 5)} ${THREAT_WORDS[threat]} (${thousands(x[at(`theirs: ${threat} worth`)]! * 1000)} credits)`
          : null,
    }),
  ),
  { indices: [at("contacts")], phrase: (x) => (x[at("contacts")]! > 0 ? `${count(x[at("contacts")]!, 10)} enemies heard but not seen` : null) },
  { indices: [at("destroyed")], phrase: (x) => (x[at("destroyed")]! > 0 ? `${count(x[at("destroyed")]!, 10)} enemies destroyed so far` : null) },
  { indices: [at("lost")], phrase: (x) => (x[at("lost")]! > 0 ? `${count(x[at("lost")]!, 10)} of ours lost so far` : null) },
  {
    indices: [at("score")],
    phrase: (x) => {
      const margin = Math.round(x[at("score")]! * 500);
      return margin > 0 ? `we lead by ${margin} points` : margin < 0 ? `we trail by ${-margin} points` : null;
    },
  },
  { indices: [at("short of ammunition")], phrase: (x) => (x[at("short of ammunition")]! > 0 ? `${Math.round(x[at("short of ammunition")]! * 100)} % of the army short of ammunition` : null) },
  { indices: [at("hurt")], phrase: (x) => (x[at("hurt")]! > 0 ? `${Math.round(x[at("hurt")]! * 100)} % of the army hurt` : null) },
  { indices: [at("loitering")], phrase: (x) => (x[at("loitering")]! > 0 ? `${count(x[at("loitering")]!, 5)} idle in quiet zones` : null) },
  { indices: [at("air defence idle")], phrase: (x) => (x[at("air defence idle")]! > 0 ? `${count(x[at("air defence idle")]!, 5)} air defence with nothing flying` : null) },
  ...Array.from({ length: ZONES }, (_, zone): Group => {
    const fighting = at(`zone ${zone + 1} fighting near` as (typeof COMMANDER_FEATURES)[number]);
    const support = at(`zone ${zone + 1} support near` as (typeof COMMANDER_FEATURES)[number]);
    return {
      indices: [fighting, support],
      phrase: (x, name) => {
        const f = count(x[fighting]!, 5);
        const s = count(x[support]!, 5);
        if (s > 0 && f === 0) return `only support (${s}) near the ${name(zone)} zone`;
        return f > 0 ? `${f} fighting units${s > 0 ? ` and ${s} support` : ""} near the ${name(zone)} zone` : null;
      },
    };
  }),
  ...THREATS.map((threat): Group => {
    const index = at(`${threat}: theirs seen lately − ours`);
    return {
      indices: [index],
      phrase: (x) => {
        const more = Math.round(x[index]! * 5);
        return more > 0 ? `East has shown ${more} more ${THREAT_WORDS[threat]} than we field` : more < 0 ? `we field ${-more} more ${THREAT_WORDS[threat]} than East has shown` : null;
      },
    };
  }),
  ...Array.from({ length: ZONES }, (_, zone): Group => {
    const index = at(`zone ${zone + 1} East's armour near` as (typeof COMMANDER_FEATURES)[number]);
    return { indices: [index], phrase: (x, name) => (x[index]! > 0 ? `East's armour (${count(x[index]!, 5)}) near the ${name(zone)} zone` : null) };
  }),
];

/** a stance's band, as the seat plays it (−0.3: holds its fire; +0.3: attack-moves) */
export const stanceWord = (stance: number) => (stance > 0.3 ? "attacking" : stance < -0.3 ? "holding back" : "balanced");
const band = (stance: number) => (stance > 0.3 ? 1 : stance < -0.3 ? -1 : 0);

/** What the decision was, and what it saw: the commander's network, its inputs and its outputs at one word. */
export interface DecisionInput {
  /** the commander's network (absent with `run`) */
  params?: Float32Array;
  hidden?: number;
  /** #772: the commander's outputs from inputs when it isn't a network (a script's rules) */
  run?: (input: Float32Array, out: Float32Array) => void;
  input: Float32Array;
  output: Float32Array;
  /** seconds of fighting */
  timeS: number;
  /** each kind's order as told before this word (null: the fighting's first; a kind's null: never told, not fielded then), and now */
  before: readonly (KindOrder | null)[] | null;
  after: readonly KindOrder[];
  /** the zones the map has (of `ZONES`) */
  zones: number;
  /** its units by kind, on the field and on their way */
  have: readonly number[];
  /** what it bought now (`counters`: the threat it answers; null: for the mix), and whether its credits forced it */
  purchase: { kind: ArmataKind; counters: Threat | null } | null;
  forced: boolean;
  /** the kind it resold now (null: none) */
  resold: ArmataKind | null;
  /** a zone's name (default: left, middle, right as the side faces the enemy) */
  zoneName?: (zone: number) => string;
  /** #733: each kind's units split across the zones by its shares (told as the split) */
  split?: boolean;
}

/** The margins below which a choice is "narrow" and above which it is "clear". */
const NARROW = 0.15;
const CLEAR = 0.6;
/** a group's weight in a decision must reach this share of the decision's margin (and 0.02) to be a reason */
const REASON_SHARE = 0.2;
const REASONS = 2;

/** The commander's word in lines: what changed and why (empty: nothing worth saying). */
export function explainDecision(decision: DecisionInput): CommanderNote {
  const { input, output, before, after, zones, have, purchase, forced, resold } = decision;
  const zoneName = decision.zoneName ?? ((zone: number) => ZONE_NAMES[zone] ?? `${zone + 1}`);
  const scratch = new Float32Array(decision.hidden ?? 0);
  const run = decision.run ?? ((changed: Float32Array, out: Float32Array) => forward(decision.params!, decision.hidden!, changed, scratch, out));
  // the network run again with each group taken out (only groups with something in them)
  const live = GROUPS.filter((group) => group.indices.some((index) => input[index] !== 0));
  const ablated = live.map((group) => {
    const changed = Float32Array.from(input);
    for (const index of group.indices) changed[index] = 0;
    const out = new Float32Array(output.length);
    run(changed, out);
    return out;
  });
  /** the groups that `margin` (of an output) leans on most, in words */
  const reasonsFor = (margin: (out: ArrayLike<number>) => number): string[] => {
    const full = margin(output);
    const floor = Math.max(0.02, REASON_SHARE * Math.abs(full));
    return live
      .map((group, g) => ({ group, weight: full - margin(ablated[g]!) }))
      .filter((each) => each.weight >= floor)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, REASONS)
      .map((each) => each.group.phrase(input, zoneName))
      .filter((phrase): phrase is string => phrase !== null);
  };
  const zoneMargin = (k: number, zone: number) => (out: ArrayLike<number>) => {
    const base = k * (ZONES + 1);
    let next = -Infinity;
    for (let z = 0; z < Math.min(zones, ZONES); z += 1) if (z !== zone) next = Math.max(next, out[base + z]!);
    return Number.isFinite(next) ? out[base + zone]! - next : out[base + zone]!;
  };
  const lines: CommanderLine[] = [];
  KINDS.forEach((kind, k) => {
    if ((have[k] ?? 0) <= 0) return;
    const now = after[k]!;
    const was = before?.[k] ?? undefined;
    // split: a move is its main zone changing, or its shares moving by a quarter or more
    const shifted = !!decision.split && !!was?.shares && !!now.shares && now.shares.some((share, z) => Math.abs(share - (was.shares![z] ?? 0)) >= 0.25);
    const moved = !was || was.zone !== now.zone || shifted;
    const turned = !was || band(was.stance) !== band(now.stance);
    if (!moved && !turned) return;
    if (moved) {
      const margin = zoneMargin(k, now.zone)(output);
      const sure = margin < NARROW ? ", narrowly" : margin > CLEAR ? ", clearly" : "";
      const from = was ? ` (from the ${zoneName(was.zone)})` : "";
      const parts = decision.split && now.shares ? now.shares.map((share, z) => ({ z, share })).filter((each) => each.share >= 0.15).sort((a, b) => b.share - a.share) : [];
      const where =
        parts.length > 1
          ? `${capital(KIND_WORDS[kind])} split: ${parts.map((each) => `${zoneName(each.z)} ${Math.round(each.share * 100)} %`).join(", ")}`
          : `${capital(KIND_WORDS[kind])} to the ${zoneName(now.zone)} zone${from}`;
      lines.push({
        tag: "zone",
        kind,
        text: `${where}, ${stanceWord(now.stance)}${parts.length > 1 ? "" : sure}`,
        reasons: reasonsFor(zoneMargin(k, now.zone)),
      });
    } else {
      const sign = Math.sign(now.stance) || 1;
      lines.push({
        tag: "stance",
        kind,
        text: `${capital(KIND_WORDS[kind])} now ${stanceWord(now.stance)} (were ${stanceWord(was!.stance)}) at the ${zoneName(now.zone)} zone`,
        reasons: reasonsFor((out) => sign * out[k * (ZONES + 1) + ZONES]!),
      });
    }
  });
  if (purchase) {
    const k = KINDS.indexOf(purchase.kind);
    if (purchase.counters) {
      lines.push({ tag: "counter", kind: purchase.kind, text: `Orders ${KIND_ONE[purchase.kind]} to answer East's ${THREAT_WORDS[purchase.counters]}`, reasons: reasonsFor((out) => out[COUNTER_OUT]!) });
    } else {
      const shares = armyShares(output);
      const wanted = KINDS.map((each, index) => ({ each, share: shares[index]! }))
        .sort((a, b) => b.share - a.share)
        .slice(0, 3)
        .map(({ each, share }) => `${KIND_WORDS[each]} ${Math.round(share * 100)} %`)
        .join(", ");
      const mean = (out: ArrayLike<number>) => KINDS.reduce((sum, _, index) => sum + out[BUY_BASE + index]!, 0) / KINDS.length;
      lines.push({
        tag: "buy",
        kind: purchase.kind,
        text: `Orders ${KIND_ONE[purchase.kind]}${forced ? " (credits past 600 are spent)" : ""}: the army it wants is ${wanted}`,
        reasons: reasonsFor((out) => out[BUY_BASE + k]! - mean(out)),
      });
    }
  }
  if (resold) lines.push({ tag: "resell", kind: resold, text: `Resold ${KIND_ONE[resold]}, idle`, reasons: reasonsFor((out) => out[RESELL_OUT]!) });
  return { timeS: decision.timeS, lines };
}
