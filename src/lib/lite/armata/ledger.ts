import { z } from "zod";
import type { FrameUnit } from "@/lib/armata/sim/frames";

/**
 * #733, each side's money and service in a battle, as both sides' views show it: the credits it has, what it received
 * (income, bounties, refunds), what of that came from refunds (reimbursed), what it spent, and its fills (a unit
 * repaired or rearmed: each time its health or ammunition starts to rise). Pure.
 *
 * A refund (#769) pays when its unit leaves the field (Armata's docs: a unit sent home pays "when it leaves the field",
 * a jet out of fuel withdraws and is refunded), and Armata's match report, the only place that names refunds, comes
 * once the match is over. So during the battle a refund is a look where one of the side's units that was leaving (its
 * view says `withdrawing`, or its seat resold it) is gone: what the credits rose by, less the interval's income and
 * plus what it bought meanwhile, at most the price of what left. When the report comes, its refunds' amounts replace it.
 */

export interface SideLedger {
  credits: number;
  received: number;
  reimbursed: number;
  spent: number;
  fills: number;
}

export interface LedgerOptions {
  /** the game's ticks a second (a look's interval, for its income) */
  tickHz: number;
  /** a unit kind's price (undefined: unknown) */
  price: (kind: string) => number | undefined;
}

const ViewSchema = z.object({
  own: z
    .array(z.object({ id: z.number(), kind: z.string(), owner: z.number().nullable().optional(), withdrawing: z.boolean().optional() }))
    .default([]),
  skirmish: z
    .object({
      players: z
        .array(
          z.object({
            index: z.number().optional(),
            id: z.string(),
            credits: z.number(),
            incomePerMinute: z.number().optional(),
            pending: z.array(z.object({ id: z.number(), kind: z.string(), carrier: z.string().nullable().optional() })).default([]),
          }),
        )
        .default([]),
      report: z
        .object({ events: z.array(z.object({ kind: z.string(), tick: z.number().nullable(), side: z.string(), amount: z.number().nullable().optional() })) })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

interface SideState {
  credits?: number;
  /** its units at the last look (id → kind), and which of them were leaving the field */
  units: Map<number, string>;
  leaving: Set<number>;
  /** the purchases on their way at the last look */
  pending: Set<number>;
}

export class Ledgers {
  private readonly sides = new Map<string, SideLedger>();
  private readonly states = new Map<string, SideState>();
  private readonly lastUnits = new Map<string, { health: number; ammo: number | undefined; rising: boolean }>();
  private lastTick = -1;

  /** `players`: each side's player id (its credits are its player's) */
  constructor(
    private readonly players: Record<string, string>,
    private readonly options: LedgerOptions,
  ) {
    for (const side of Object.keys(players)) {
      this.sides.set(side, { credits: 0, received: 0, reimbursed: 0, spent: 0, fills: 0 });
      this.states.set(side, { units: new Map(), leaving: new Set(), pending: new Set() });
    }
  }

  /**
   * One look: each side's raw view (its units, its wallet, the match report), the frame (both sides' units) and, by
   * side, the units its seat resold (`LiteSeat.resoldIds`: on Lite Sim they go at once, never seen withdrawing).
   */
  look(tick: number, raws: Record<string, unknown>, units: FrameUnit[], resold: Record<string, ReadonlySet<number> | undefined> = {}): void {
    const intervalS = this.lastTick < 0 ? 0 : Math.max(0, tick - this.lastTick) / this.options.tickHz;
    const price = (kind: string | null | undefined) => (kind ? (this.options.price(kind) ?? 0) : 0);
    for (const [side, playerId] of Object.entries(this.players)) {
      const ledger = this.sides.get(side)!;
      const state = this.states.get(side)!;
      const parsed = ViewSchema.safeParse(raws[side]);
      const skirmish = parsed.success ? parsed.data.skirmish : null;
      const player = skirmish?.players.find((each) => each.id === playerId);
      if (!parsed.success || !player) continue;
      const sold = resold[side];
      const own = parsed.data.own.filter((unit) => unit.owner == null || player.index === undefined || unit.owner === player.index);
      const present = new Map(own.map((unit) => [unit.id, unit.kind]));
      // what left the field since the last look: a unit that was leaving (or resold), gone now
      let left = 0;
      let leftWorth = 0;
      for (const [id, kind] of state.units) {
        if (present.has(id) || !(state.leaving.has(id) || sold?.has(id))) continue;
        left += 1;
        leftWorth += price(kind);
      }
      // what it bought meanwhile: a purchase is paid when it's confirmed (with its squad's carrier)
      let bought = 0;
      for (const each of player.pending) if (!state.pending.has(each.id)) bought += price(each.kind) + price(each.carrier);
      state.units = present;
      state.leaving = new Set(own.filter((unit) => unit.withdrawing || sold?.has(unit.id)).map((unit) => unit.id));
      state.pending = new Set(player.pending.map((each) => each.id));

      const before = state.credits;
      state.credits = player.credits;
      ledger.credits = Math.round(player.credits);
      if (before !== undefined) {
        // what came in: the change, with the purchases seen put back (a refund and a purchase can share a look)
        const inflow = player.credits - before + bought;
        ledger.spent += bought;
        if (inflow > 0) ledger.received += inflow;
        else ledger.spent -= inflow;
        if (left > 0) {
          const refund = inflow - ((player.incomePerMinute ?? 0) * intervalS) / 60;
          // under a credit, it's the wallet's rounding; a price unknown doesn't cap it
          if (refund >= 1) ledger.reimbursed += leftWorth > 0 ? Math.min(refund, leftWorth) : refund;
        }
      }
      // the match is over: its report names every refund and what it returned
      const events = skirmish?.report?.events;
      if (events) {
        const refunds = events.filter((event) => event.kind === "refund" && event.side === side);
        if (refunds.every((event) => typeof event.amount === "number")) ledger.reimbursed = refunds.reduce((sum, event) => sum + event.amount!, 0);
      }
    }
    for (const unit of units) {
      const key = `${unit.side}:${unit.id}`;
      const before = this.lastUnits.get(key);
      const rising = !!before && (unit.health > before.health + 0.5 || (unit.ammo !== undefined && before.ammo !== undefined && unit.ammo > before.ammo + 0.5));
      // a fill: its health or ammunition starts to rise (a supply truck at work; a run of rises is one fill)
      if (rising && !before.rising) {
        const ledger = this.sides.get(unit.side);
        if (ledger) ledger.fills += 1;
      }
      this.lastUnits.set(key, { health: unit.health, ammo: unit.ammo, rising });
    }
    this.lastTick = tick;
  }

  /** Each side's ledger now (rounded). */
  now(): Record<string, SideLedger> {
    const out: Record<string, SideLedger> = {};
    for (const [side, ledger] of this.sides) out[side] = { credits: ledger.credits, received: Math.round(ledger.received), reimbursed: Math.round(ledger.reimbursed), spent: Math.round(ledger.spent), fills: ledger.fills };
    return out;
  }
}
