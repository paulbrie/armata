import type { CommanderDecision, WireOrder } from "@/schemas/armata/orders";
import { playsOnArmata, type LiteSave } from "@/schemas/entities/lite";
import type { SendResult } from "@/lib/armata/battle";
import { lastLines, type Commander, type DecisionInput } from "@/lib/armata/commanders/types";
import type { BattleContext } from "@/lib/armata/situation";
import { frameOf, killKey, killsOf } from "@/lib/armata/sim/frames";
import { seededRandom } from "../map";
import { createSlots } from "../trainer";
import { ARMATA_KINDS as KINDS } from "./kinds";
import { KIND_WORDS, stanceWord, type CommanderNote } from "./explain";
import { ZONE_NAMES, type KindOrder } from "./commander-net";
import { ARMATA_LAYOUT } from "./trainer";
import { expertsFrom } from "./experts";
import { LiteSeat } from "./seat";
import { liteAnnotations } from "./annotations";
import type { WatcherNote } from "@/lib/armata/annotations";
import type { PlainView } from "@/schemas/armata/view";

/**
 * #767, networks saved from /training playing a live Armata battle as an agent: the same seat as in training
 * (`seat.ts`: its commander's word every few seconds, its units' every second, within the game's orders a second), fed
 * by the agent's own view each second. A live battle shows only our side: the other side's own view (what training
 * reads for its rewards, and for the kills it counts before the match report) isn't there, nor is the map's scenario
 * (no cover: units don't seek houses and tree lines). Pure.
 */

export class LiteCommander implements Commander {
  readonly kind = "lite" as const;
  readonly model: string;
  readonly pace = "second" as const;
  private readonly brains: Float32Array[];
  private seat: LiteSeat | null = null;
  /** the battle the seat plays (a new context: a new battle, a new seat) */
  private battle: BattleContext | null = null;
  private mostRounds = new Map<string, number>();
  private killsSeen = new Set<string>();
  /** #945: the view of the last decision and its commander's latest word (the watchers' notes) */
  private lastView: PlainView | null = null;
  private commanderLine: string | null = null;

  constructor(
    private readonly name: string,
    private readonly save: LiteSave,
  ) {
    if (!playsOnArmata(save)) throw new Error(`“${name}” is a save of lite's own simulator (version ${save.version}): it can't play Armata`);
    this.model = name;
    // slots the save lacks (a kind it never fielded) get fresh networks, as the home page's battle does
    this.brains = createSlots(save.config, seededRandom(1), save.slots, ARMATA_LAYOUT).map((slot) => Float32Array.from(slot.params));
  }

  private seatFor(context: BattleContext): LiteSeat {
    if (this.seat && this.battle === context) return this.seat;
    this.battle = context;
    this.mostRounds = new Map();
    this.killsSeen = new Set();
    this.lastView = null;
    this.commanderLine = null;
    this.seat = new LiteSeat({
      context,
      hidden: this.save.config.hidden,
      brains: this.brains,
      rewards: this.save.rewards,
      // the battle's length as it trained (its inputs read the time gone as a share of it)
      duration: this.save.config.duration,
      explain: true,
      links: this.save.config.links,
      filterRequests: this.save.config.filterRequests,
      splitZones: this.save.config.zones === "split",
      // #945: the kinds its save plays by a deterministic expert (the Apache's rule…)
      experts: expertsFrom(this.save.config.experts, this.save.config.ruleSets),
    });
    return this.seat;
  }

  /** The live view's lines (the Army tab): each kind's zone and stance, its units fielded and bought, what its seat counted. */
  liveLines(): string[] {
    const seat = this.seat;
    if (!seat) return [];
    const split = this.save.config.zones === "split";
    const fielded = fieldedByKind(seat);
    const lines = KINDS.flatMap((kind, k) => {
      const count = fielded.get(kind);
      if (!count) return [];
      const order = seat.kindOrders[k]!;
      return [`${KIND_WORDS[kind]}: ${zonesOf(order, split)}, ${stanceWord(order.stance)} (stance ${order.stance.toFixed(2)}); ${count} fielded, ${seat.bought[kind]} bought`];
    });
    const refusals = Object.entries(seat.refusals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([reason, count]) => `${reason} ×${count}`);
    return [
      ...lines,
      `Destroyed ${seat.destroyed}, lost ${seat.lost}${seat.refused ? `, orders refused ${seat.refused}` : ""}`,
      ...(refusals.length ? [`Refused: ${refusals.join("; ")}`] : []),
    ];
  }

  async decide({ context, view, instructions }: DecisionInput): Promise<CommanderDecision> {
    if (!view) throw new Error("A network from Training plays from the battle's view, and none came");
    const seat = this.seatFor(context);
    const { plain, raw } = view;
    const frame = frameOf(context, [{ side: context.me.side, view: plain, raw }], this.mostRounds);
    const kills = killsOf(context, raw).filter((kill) => {
      const key = killKey(kill);
      if (this.killsSeen.has(key)) return false;
      this.killsSeen.add(key);
      return true;
    });
    // (#945: the view as it came too: an expert reads the missiles in flight from it)
    const look = { tick: plain.tick, timeS: plain.tick / context.tickHz, view: plain, enemy: null, frame, kills, raw };
    seat.observe(look);
    const orders = seat.decide(look);
    const notes = seat.takeNotes();
    this.lastView = plain;
    const latest = notes.at(-1)?.lines.at(-1);
    if (latest) this.commanderLine = `${latest.tag}: ${latest.text}`;
    return {
      plan: planOf(seat, this.save.config.zones === "split"),
      rationale: notesText(notes, 1200),
      explanation: notesText(notes, 4000),
      orders,
      // networks can't read: say so, rather than leave the person waiting for an answer
      reply: instructions.some((instruction) => instruction.fresh) ? LITE_REPLY : "",
    };
  }

  /** #945: what its commander last said and its units chose, for the people watching (armata.game's annotations). */
  annotations(): WatcherNote[] {
    if (!this.seat || !this.battle || !this.lastView) return [];
    return liteAnnotations(this.seat, this.lastView, this.battle, this.commanderLine);
  }

  settle(orders: readonly WireOrder[], result: SendResult | null): void {
    if (!this.seat || !orders.length) return;
    // a batch refused whole: each of its orders refused for that reason
    const whole = result?.refused[0] ?? (result ? null : "not sent");
    const acks = orders.map((_, index) => result?.acks[index] ?? { error: { reason: whole ?? "unknown" } });
    this.seat.settle(orders, acks);
  }
}

const zoneName = (zone: number) => `the ${ZONE_NAMES[zone] ?? `${zone + 1}`} zone`;

/** A kind's zone, or (split) its zones by share: "the middle zone (60%), the right zone (40%)". */
function zonesOf(order: KindOrder, split: boolean): string {
  // (a kind not split goes whole to its highest-scored zone, whatever its shares)
  if (!split || !order.shares) return zoneName(order.zone);
  return order.shares
    .map((share, zone) => ({ share, zone }))
    .filter(({ share }) => share >= 0.05)
    .sort((a, b) => b.share - a.share)
    .map(({ share, zone }) => `${zoneName(zone)} (${Math.round(share * 100)}%)`)
    .join(", ");
}

/** The units the seat has fielded this battle, by kind. */
function fieldedByKind(seat: LiteSeat): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of seat.fielded) {
    const kind = seat.kindOf(id);
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return counts;
}

/** Its commander's standing orders, a line per kind fielded: "infantry: the middle zone (60%), the right zone (40%), attacking". */
function planOf(seat: LiteSeat, split: boolean): string {
  const fielded = fieldedByKind(seat);
  const lines = KINDS.flatMap((kind, k) => {
    if (!fielded.has(kind)) return [];
    const order = seat.kindOrders[k]!;
    return [`${KIND_WORDS[kind]}: ${zonesOf(order, split)}, ${stanceWord(order.stance)}`];
  });
  const bought = KINDS.filter((kind) => seat.bought[kind] > 0).map((kind) => `${seat.bought[kind]} ${KIND_WORDS[kind]}`);
  return [
    lines.length ? lines.join("; ") : "No units on the field yet.",
    bought.length ? `Bought so far: ${bought.join(", ")}.` : "",
    `Units lost ${seat.lost}${seat.refused ? `; orders refused ${seat.refused}` : ""}.`,
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 1200);
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/**
 * The commander's decisions in words (`explain.ts`), a line each: `<m:ss> <tag>: <text>` and ` because <r1>; <r2>` when
 * inputs drove it (#768: the extension reads it back as /training's Commander card, a chip per tag). Whole lines only,
 * the newest kept when they don't all fit in `max` characters.
 */
export function notesText(notes: readonly CommanderNote[], max: number): string {
  const lines = notes.flatMap((note) =>
    note.lines.map((line) => `${clock(note.timeS)} ${line.tag}: ${line.text}${line.reasons.length ? ` because ${line.reasons.join("; ")}` : ""}`),
  );
  return lastLines(lines, max);
}

/** For a person's message in the chat: networks can't read. */
export const LITE_REPLY = "I'm a set of small neural networks trained on /training: I can't read instructions. Switch this AI to Claude on the Agents page to command it.";
