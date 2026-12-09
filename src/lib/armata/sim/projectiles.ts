import type { FrameUnit } from "./frames";

/**
 * #733, the shots drawn on a battle's map: what each unit's weapons aim at in the frame shown, as projectiles in flight
 * at the replay's clock. Armata's frames say who aims at whom each second, not each round, so the shots are drawn, not
 * recorded: each shooter–target pair fires on a rhythm of its own (its weapon's look: a rifle's burst, a gun's tracer,
 * an artillery shell's arc, a missile with its smoke, a helicopter's rockets), offset by a hash of the pair so they
 * don't fire together. A pure function of the frame and the clock: paused, the shots hang in the air; replayed, the
 * same. At a fast replay a flight is stretched to stay visible (a tenth of a second at 10× is a hundredth of a second).
 */

export type ShotLook = "bullets" | "tracer" | "shell" | "missile" | "rocket";

export interface Shot {
  key: string;
  look: ShotLook;
  from: [number, number];
  to: [number, number];
  /** 0 → 1 in flight; above 1: its impact (to `1 + IMPACT`) */
  progress: number;
  side: string;
}

/** how long a look flies, and how often a pair fires it (seconds of battle, at 1×) */
export const LOOKS: Record<ShotLook, { flightS: number; everyS: number }> = {
  bullets: { flightS: 0.18, everyS: 0.6 },
  tracer: { flightS: 0.3, everyS: 2.5 },
  shell: { flightS: 1.6, everyS: 4 },
  missile: { flightS: 1, everyS: 4.5 },
  rocket: { flightS: 0.45, everyS: 1.5 },
};
/** an impact's flash, as a share of the flight */
export const IMPACT = 0.35;
/** a flight shown at least this long on the wall clock (seconds) */
const SEEN_S = 0.22;
/** the shots drawn at most (the busiest frames) */
const MOST = 160;

/** The look of a shot from its shooter's category (the shop's: inf, rec, veh, hel, air, sup) at a target. */
export function lookOf(shooter: string | null, targetFlies: boolean, metres: number): ShotLook {
  if (targetFlies && shooter !== "inf" && shooter !== "rec") return "missile";
  if (shooter === "air") return "missile";
  if (shooter === "hel") return "rocket";
  if (shooter === "sup") return metres > 700 ? "shell" : "tracer";
  if (shooter === "veh") return "tracer";
  return "bullets";
}

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

/**
 * The shots in the air at `timeS` (seconds of the battle, the replay's clock) for the frame shown: `category` gives a
 * unit kind's category, `speed` the replay's (a flight is stretched to `SEEN_S` of the wall clock at least).
 */
export function shotsAt(frame: { timeS: number; units: FrameUnit[] }, timeS: number, category: (kind: string) => string | null, speed = 1): Shot[] {
  const byId = new Map(frame.units.map((unit) => [`${unit.side}:${unit.id}`, unit]));
  const shots: Shot[] = [];
  for (const unit of frame.units) {
    for (const target of unit.targets ?? []) {
      const victim = target.kind === "unit" ? byId.get(`${target.side}:${target.id}`) : undefined;
      const metres = Math.hypot(target.x - unit.x, target.y - unit.y);
      const victimCategory = victim ? category(victim.kind) : null;
      const look = lookOf(category(unit.kind), victimCategory === "hel" || victimCategory === "air", metres);
      const { flightS, everyS } = LOOKS[look];
      const flight = Math.max(flightS, SEEN_S * speed);
      const every = Math.max(everyS, flight * 1.4);
      const key = `${unit.side}:${unit.id}>${target.kind === "unit" ? `${target.side}:${target.id}` : `${Math.round(target.x)},${Math.round(target.y)}`}`;
      const phase = hash(key) * every;
      // the shots fired before now still flying (or bursting): those fired from (now − flight × (1 + IMPACT)) on
      const first = Math.ceil((timeS - flight * (1 + IMPACT) - phase) / every);
      for (let n = first; n * every + phase <= timeS; n += 1) {
        const fired = n * every + phase;
        // only those fired while the frame shown lasts (its second), not before it began
        if (fired < frame.timeS - flight) continue;
        shots.push({ key: `${key}#${n}`, look, from: [unit.x, unit.y], to: [target.x, target.y], progress: (timeS - fired) / flight, side: unit.side });
      }
      if (shots.length >= MOST) return shots;
    }
  }
  return shots;
}

/** Where a shot is at `progress` (0 → 1) along its flight: a straight line, or an arc for a shell; and its heading. */
export function shotPoint(shot: Pick<Shot, "look" | "from" | "to">, progress: number): { x: number; y: number; angle: number } {
  const t = Math.min(1, Math.max(0, progress));
  const [x1, y1] = shot.from;
  const [x2, y2] = shot.to;
  if (shot.look !== "shell") return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t, angle: Math.atan2(y2 - y1, x2 - x1) };
  // a shell's arc: lifted "up" the map by a quarter of its range at its top
  const lift = Math.hypot(x2 - x1, y2 - y1) * 0.25;
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2 - lift * 2;
  const x = (1 - t) ** 2 * x1 + 2 * (1 - t) * t * cx + t * t * x2;
  const y = (1 - t) ** 2 * y1 + 2 * (1 - t) * t * cy + t * t * y2;
  const dx = 2 * (1 - t) * (cx - x1) + 2 * t * (x2 - cx);
  const dy = 2 * (1 - t) * (cy - y1) + 2 * t * (y2 - cy);
  return { x, y, angle: Math.atan2(dy, dx) };
}
