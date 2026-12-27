import { LINK_INPUTS, LINK_OUTPUTS } from "./links";
import { ARMIES } from "@/schemas/entities/tnn";
import type { NetShape } from "../brain";
import { AIM_OUTPUTS } from "./artillery";

/**
 * #733, a unit's network on Armata's battle: what it sees (`UNIT_FEATURES`, from Armata's view of its side, in its
 * side's terms: `frame.ts`) → one tanh hidden layer → what it does (`UNIT_OUTPUTS`). Every unit of a kind plays its
 * kind's network. Its commander's order is a point (its kind's zone) and a stance; the network says how to get on
 * with it: go there, engage the nearest enemy its side has identified, hold (a howitzer sets up), fall back, smoke,
 * ride (a squad boards a carrier near it; a carrier lets its squad off), take cover (a squad occupies the nearest house,
 * a vehicle drives into the nearest tree line; in cover, it stays), get repaired (go to the nearest supply truck). A
 * supply truck's "engage" takes it to the nearest friend that's hurt or short of ammunition, its "hold" sets it up
 * (it serves within 50 m). The orders are Armata's own (`seat.ts`).
 */

export const UNIT_FEATURES = [
  "bias",
  "strength",
  "aboard",
  "time",
  // its order: the point its kind's zone gives it, and the stance
  "goal across",
  "goal ahead",
  "goal distance",
  "stance",
  // the nearest enemy its side has identified
  "enemy across",
  "enemy ahead",
  "enemy distance",
  "enemy flies",
  "enemies near",
  "contacts near",
  "friends close",
  // a squad: the nearest carrier with room
  "seat across",
  "seat ahead",
  "seat distance",
  "target in range",
  "hit lately",
  "suppressed",
  "moving",
  "carrying",
  "smoke ready",
  // in cover (a house it occupies, a tree line), and the nearest cover it could take (a squad: a house or a tree line;
  // a vehicle: a tree line), added at the end: networks from before keep their weights
  "in cover",
  "cover across",
  "cover ahead",
  "cover distance",
  // its ammunition left (a share of the most it carried; 1: its weapons never run out), the nearest friend that's
  // hurt or short of ammunition (a supply truck's work), and the nearest supply truck of ours (where to be repaired)
  "ammunition",
  "hurt friend across",
  "hurt friend ahead",
  "hurt friend distance",
  "supply across",
  "supply ahead",
  "supply distance",
  // #945: the army it plays (1 for its own): a T-90 is not an Abrams; at the end
  ...ARMIES.map((army) => `army: ${army}` as const),
  // #930, the standoff, at the end: the nearest enemy ground unit its side has identified (km, as "enemy distance";
  // that one may be an aircraft), and 1 when one has it within its own reach against the ground (`standoff.ts`)
  "ground enemy distance",
  "in enemy reach",
  ...LINK_INPUTS,
] as const;

// #945, at the end (kept networks read them as 0: the nearest target, as before): what a howitzer's "engage" weighs in
// the enemies in its reach (`artillery.ts`: near, in a group, soft, standing still)
export const UNIT_OUTPUTS = ["go", "engage", "hold", "back", "smoke", "ride", "cover", "repair", ...AIM_OUTPUTS, ...LINK_OUTPUTS] as const;
export type UnitIntent = "go" | "engage" | "hold" | "back";
export const INTENTS: readonly UnitIntent[] = ["go", "engage", "hold", "back"];

export const ARMATA_UNIT_NET: NetShape = {
  inputs: UNIT_FEATURES.length,
  outputs: UNIT_OUTPUTS.length,
  legacy: { inputs: 40, outputs: 12 },
};

/** what "nothing there" reads as: far away (km), no direction */
export const FAR_KM = 2;
/** enemies this near count in "enemies near" / "contacts near" (metres) */
export const NEAR_ENEMY_M = 600;
/** friends this near count in "friends close": one shell gets both */
export const CLOSE_FRIEND_M = 60;
/** a squad looks for a seat this far */
export const SEAT_M = 400;

export const clampKm = (km: number) => Math.max(-FAR_KM, Math.min(FAR_KM, km));

/** The intent its outputs pick: the largest of go, engage, hold and back. */
export function intentOf(out: ArrayLike<number>): UnitIntent {
  let best = 0;
  for (let index = 1; index < INTENTS.length; index += 1) if (out[index]! > out[best]!) best = index;
  return INTENTS[best]!;
}

export const SMOKE_OUT = 4;
export const RIDE_OUT = 5;
export const COVER_OUT = 6;
export const REPAIR_OUT = 7;
/** #945: the first of the four "aim" outputs (`AIM_OUTPUTS`) */
export const AIM_OUT = 8;
/** a friend this hurt (strength below), or this short of ammunition (share below), needs a supply truck */
export const HURT_BELOW = 0.7;
export const SHORT_BELOW = 0.3;
/** a supply truck serves within this (Armata's `service.radius_m`), metres */
export const SERVICE_M = 50;
/** cover this near is taken when the network asks (metres) */
export const COVER_M = 300;
