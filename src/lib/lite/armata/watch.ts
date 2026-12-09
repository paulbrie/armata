import type { CommanderNote } from "./explain";
import type { Point } from "@/schemas/armata/orders";
import type { BattleKill, FrameUnit } from "@/lib/armata/sim/frames";
import type { ArmataKind as UnitKind } from "./kinds";
import type { KindOrder } from "./commander-net";
import type { SideLedger } from "./ledger";
import type { MatchLook } from "./match";
import type { LiteSeat } from "./seat";

/**
 * #733, the battle /lite shows, a second of it at a time: both sides' units where they stand (Armata's frame: health,
 * what each one aims at), and for each side its networks play, what its commander ordered and bought and what each
 * of its units' networks saw and chose (the Orders and Network cards draw them).
 */

export interface WatchSide {
  /** each kind's zone and stance (`KINDS` order) */
  orders: KindOrder[];
  /** the zones, left to right as this side faces the enemy: their objectives' ids and centres */
  zones: { id: string; center: Point }[];
  credits: number;
  incomePerMinute: number | null;
  /** units on the field, of the cap */
  fielded: number;
  cap: number | null;
  bought: Record<UnitKind, number>;
  /** what it resold (Armata's refund), by kind */
  resold: Record<UnitKind, number>;
  /** the enemy it has identified, by threat: what each is worth (what its counters answer) */
  threats: Record<string, number>;
  /** its purchases made to counter a threat (the kind, the threat, when) */
  counters: { kind: UnitKind; counters: string; timeS: number }[];
  destroyed: number;
  lost: number;
  /** orders the game refused so far, by kind of order and reason */
  refused: number;
  refusals: Record<string, number>;
  commander: { input: number[]; output: number[] };
  /** #733: the commander's decisions in words since the frame before (the battle shown's) */
  notes?: CommanderNote[];
  /** by unit id: its kind (lite's), its goal, and its network's last inputs, outputs and choice */
  units: Record<number, { kind: UnitKind; goal: Point | null; input: number[]; output: number[]; intent: string; zone?: number }>;
}

export interface WatchFrame {
  tick: number;
  timeS: number;
  /** seconds of fighting (0 in the preparation) */
  fightingS: number;
  phase: string | null;
  units: FrameUnit[];
  holders: Record<string, string | null>;
  scores: Record<string, number>;
  result: string | null;
  kills: BattleKill[];
  /** by side ("blue", "red"): the sides its networks play */
  sides: Record<string, WatchSide>;
  /** by side: credits received, reimbursed and spent, and fills, so far (both sides, whoever plays them) */
  ledgers: Record<string, SideLedger>;
}

function sideOf(seat: LiteSeat): WatchSide {
  const situation = seat.situation;
  const units: WatchSide["units"] = {};
  for (const [id, decision] of seat.decisions) {
    const kind = seat.kindOf(id);
    if (!kind) continue;
    units[id] = { kind, goal: seat.goalFor(id), input: decision.input, output: decision.output, intent: decision.intent, zone: seat.zoneIndexOf(id, kind) };
  }
  return {
    orders: seat.kindOrders.map((order) => ({ ...order })),
    zones: seat.zones.map((zone) => ({ id: zone.id, center: zone.center })),
    credits: situation?.wallet?.credits ?? 0,
    incomePerMinute: situation?.wallet?.incomePerMinute ?? null,
    fielded: situation?.wallet?.units ?? situation?.own.length ?? 0,
    cap: situation?.wallet?.cap ?? null,
    bought: { ...seat.bought },
    resold: { ...seat.resold },
    threats: seat.situation ? seat.threats(seat.situation) : {},
    counters: seat.counters.map((each) => ({ ...each })),
    destroyed: seat.destroyed,
    lost: seat.lost,
    refused: seat.refused,
    refusals: { ...seat.refusals },
    commander: { input: Array.from(seat.commanderInput), output: Array.from(seat.commanderOutput) },
    notes: seat.takeNotes(),
    units,
  };
}

export function watchFrameOf(look: MatchLook): WatchFrame {
  const sides: Record<string, WatchSide> = { [look.seats.blue.side]: sideOf(look.seats.blue) };
  if (look.seats.red) sides[look.seats.red.side] = sideOf(look.seats.red);
  return {
    tick: look.tick,
    timeS: Math.round(look.timeS * 10) / 10,
    fightingS: Math.round(look.fightingS * 10) / 10,
    phase: look.frame.phase,
    units: look.frame.units,
    holders: look.frame.holders,
    scores: look.frame.scores,
    result: look.frame.result,
    kills: look.kills,
    sides,
    ledgers: look.ledgers,
  };
}
