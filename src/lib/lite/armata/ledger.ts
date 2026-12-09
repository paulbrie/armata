import { z } from "zod";
import type { FrameUnit } from "@/lib/armata/sim/frames";

/**
 * #733, each side's money and service in a battle, as both sides' views show it: the credits it has, what it received
 * (income, bounties, refunds), what of that came from refunds (reimbursed: a look with a refund of its own), what it
 * spent, and its fills (a unit repaired or rearmed: each time its health or ammunition starts to rise). Pure.
 */

export interface SideLedger {
  credits: number;
  received: number;
  reimbursed: number;
  spent: number;
  fills: number;
}

const ReportSchema = z.object({
  skirmish: z
    .object({
      players: z.array(z.object({ id: z.string(), credits: z.number() })).default([]),
      report: z
        .object({ events: z.array(z.object({ kind: z.string(), tick: z.number().nullable(), side: z.string() })) })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

export class Ledgers {
  private readonly sides = new Map<string, SideLedger>();
  private readonly lastCredits = new Map<string, number>();
  private readonly lastUnits = new Map<string, { health: number; ammo: number | undefined; rising: boolean }>();
  private lastTick = -1;

  /** `players`: each side's player id (its credits are its player's) */
  constructor(private readonly players: Record<string, string>) {
    for (const side of Object.keys(players)) this.sides.set(side, { credits: 0, received: 0, reimbursed: 0, spent: 0, fills: 0 });
  }

  /** One look: each side's raw view (its wallet, the match report) and the frame (both sides' units). */
  look(tick: number, raws: Record<string, unknown>, units: FrameUnit[]): void {
    for (const [side, playerId] of Object.entries(this.players)) {
      const ledger = this.sides.get(side)!;
      const parsed = ReportSchema.safeParse(raws[side]);
      const skirmish = parsed.success ? parsed.data.skirmish : null;
      const player = skirmish?.players.find((each) => each.id === playerId);
      if (!player) continue;
      const refunded = (skirmish?.report?.events ?? []).some((event) => event.kind === "refund" && event.side === side && (event.tick ?? 0) > this.lastTick);
      const before = this.lastCredits.get(side);
      this.lastCredits.set(side, player.credits);
      ledger.credits = Math.round(player.credits);
      if (before === undefined) continue;
      const change = player.credits - before;
      if (change > 0) {
        ledger.received += change;
        if (refunded) ledger.reimbursed += change;
      } else ledger.spent -= change;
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
