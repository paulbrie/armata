import type { BattleContext } from "@/lib/armata/situation";
import { ARMATA_KINDS as KINDS, squadCarrierOf, variantsOf, type ArmataKind } from "./kinds";
import { BUY_BASE, COMMANDER_FEATURES, COUNTER_OUT, purchaseOf, RESELL_OUT, SPEND_OUT, ZONES } from "./commander-net";
import { FAR_KM, UNIT_FEATURES, UNIT_OUTPUTS } from "./unit-net";
import type { LiteScript } from "./script-names";
import type { SeatScript } from "./seat";

/**
 * #772, a side of an Armata battle played by fixed rules (no networks, no dice): the "Sentinel". It speaks the
 * networks' language: from the inputs a network would see, the outputs it would say (`seat.ts` turns them into
 * Armata's orders as for any network), so it plays either side, in training, the battle shown or a duel by script.
 *
 * Its doctrine:
 * - The army: armour first (tanks), squads in their IFVs to take and hold, IFVs, and air defence against what flies
 *   once it's identified (about one per aircraft, at most four). It saves for what it wants next; nothing is resold.
 * - The zones: one spearhead (tanks, air defence, supply, helicopters) on the zone that needs it most (ours being
 *   taken, else the nearest not ours with the fewest enemies near), the infantry and IFVs on the next; a zone taken
 *   and quiet is left to whoever stands there. Its choice holds until that zone is ours or lost cause.
 * - The units: engage what's in reach, fight their way to their zone otherwise; hurt vehicles go to a supply truck;
 *   artillery sets up once within reach of its zone; squads ride to their zone and get off there.
 *
 * State: only the spearhead's zone, kept from one word to the next (deterministic: the same battle, the same words).
 */

const at = (name: (typeof COMMANDER_FEATURES)[number]) => COMMANDER_FEATURES.indexOf(name);
const unitAt = (name: (typeof UNIT_FEATURES)[number]) => UNIT_FEATURES.indexOf(name);
const outAt = (name: (typeof UNIT_OUTPUTS)[number]) => UNIT_OUTPUTS.indexOf(name);
const k = (kind: ArmataKind) => KINDS.indexOf(kind);

/** a zone's inputs (`commander-net.ts`' zone features: 8 per zone after the 7 first) */
const zoneIn = (input: ArrayLike<number>, zone: number) => {
  const base = at("zone 1") + zone * 8;
  return {
    exists: input[base]! > 0,
    owner: input[base + 1]!,
    taking: input[base + 2]!,
    oursNear: input[base + 3]! * 5,
    enemiesNear: input[base + 5]! * 5,
    ahead: input[base + 7]!,
  };
};

type ZoneInput = ReturnType<typeof zoneIn> & { zone: number };

/**
 * #931, a scripted side's doctrine: every rule's number, so another way of fighting is another doctrine, not other
 * code. The Sentinel is one (`SENTINEL`); a doctrine played is deterministic all the same (no dice anywhere).
 */
export interface Doctrine {
  /** the army it buys towards: a buying score per kind, −1…1 (`armyShares` makes them shares) */
  mix: Record<ArmataKind, number>;
  /** each kind's stance (−1 survival … +1 attack) */
  stance: Record<ArmataKind, number>;
  /** the kinds that go with the spearhead (the others: to the next zone, with the infantry) */
  spearhead: readonly ArmataKind[];
  /** all to the spearhead's zone (none to a second zone) */
  oneZone: boolean;
  /** air defence: bought before anything flies is identified, one per this much of what flies (credits / 1,000), at most */
  airDefence: { early: number; perAir: number; max: number };
  /** a tank or IFV engages an enemy on the ground this near (km), or in reach */
  engageKm: number;
  /** hurt this much (strength below), a unit goes to a supply truck near it */
  repairBelow: number;
  /** artillery sets up this near its zone (km) */
  artilleryKm: number;
  /** #945: what its howitzers' fire weighs in a target (their "aim" outputs: near, in a group, soft, standing still) */
  aim: { near: number; group: number; soft: number; still: number };
  /** air defence stops this near its zone (km) */
  airDefenceKm: number;
}

export const SENTINEL: Doctrine = {
  mix: { tank: 1, infantry: 0.55, transport: 0.35, airDefense: -0.2, supply: -0.3, artillery: -1, helicopter: -1, aircraft: -1 },
  stance: { tank: 1, infantry: 0.5, transport: 0.5, airDefense: 0, supply: -1, artillery: 0, helicopter: 0.5, aircraft: 1 },
  spearhead: ["tank", "airDefense", "supply", "helicopter", "artillery", "aircraft"],
  oneZone: false,
  airDefence: { early: 0, perAir: 0.35, max: 4 },
  engageKm: 0.75,
  repairBelow: 0.45,
  artilleryKm: 0.9,
  aim: { near: 0.2, group: 1, soft: 1, still: 0.6 },
  airDefenceKm: 0.25,
};

/**
 * #931, the Phalanx: the Sentinel's rules with the infantry first (squads in their IFVs, tanks behind them), the whole
 * army on one zone at a time, and its tanks and IFVs engaging what's within a kilometre. Against E.Commander.816
 * (Training's latest commander, 2026-12-11), which beat the Sentinel on 12 of maps 101–121, it wins 17 of 20 there and
 * 17 of 20 on maps 122–141. E spreads its army across the zones; one massed group takes them one by one, and more
 * squads hold what it took.
 */
export const PHALANX: Doctrine = {
  ...SENTINEL,
  mix: { ...SENTINEL.mix, infantry: 1, tank: 0.6 },
  oneZone: true,
  engageKm: 1,
};

/**
 * #945, the Battery: the Phalanx with artillery, about two howitzers a battle (its buying score 0.65), firing at what's
 * in their reach as its `aim` weighs it (groups, soft, standing still, before near). On 64 held-out maps (301–364),
 * against the Phalanx without artillery (which as US wins 7), it wins 22 as US, and holds the US Phalanx to 10 as East.
 */
export const BATTERY: Doctrine = {
  ...PHALANX,
  mix: { ...PHALANX.mix, artillery: 0.65 },
};

/**
 * #945, the Column: the Battery as a search over its numbers found it best (2026-12-13, on the training servers: West
 * in Europe, maps 401–432 against the Phalanx and the Battery). Its tanks go with the infantry instead of leading (the
 * spearhead: air defence, supply, artillery, aircraft), more of them (0.9) and a little more artillery (0.74); its
 * tanks and IFVs engage within half a kilometre (`engageKm` 0.51), and a unit goes to repair at two thirds of its
 * strength (0.68). On held-out maps 301–364 (64 each), against the Phalanx and the Battery: as US 35 and 30, as Europe
 * 51 and 43, as Eastern 59 and 53 (the Battery against the Phalanx: 22, 31, 42; against itself as Europe: 16).
 */
export const COLUMN: Doctrine = {
  ...BATTERY,
  mix: { ...BATTERY.mix, tank: 0.9, artillery: 0.74 },
  stance: { ...BATTERY.stance, tank: 0.72, transport: 0.32, airDefense: 0.27, artillery: -0.06, helicopter: 0.64 },
  spearhead: ["airDefense", "supply", "artillery", "aircraft"],
  engageKm: 0.51,
  repairBelow: 0.68,
};

/** The Sentinel's army (its buying scores), as before #931. */
export const SENTINEL_MIX = SENTINEL.mix;
/** air defence the Sentinel buys to counter what flies, at most */
export const AIR_DEFENCE_MAX = SENTINEL.airDefence.max;

/** What each kind costs this side (its faction's machine, a squad with its carrier; Infinity: not sold). */
export function pricesOf(context: Pick<BattleContext, "units" | "me">): Record<ArmataKind, number> {
  const variants = variantsOf(context.me.faction);
  const cost = (key: string) => context.units[key]?.cost ?? Infinity;
  return Object.fromEntries(KINDS.map((kind) => [kind, cost(variants[kind]) + (kind === "infantry" ? cost(squadCarrierOf(context.me.faction)) : 0)])) as Record<ArmataKind, number>;
}

/** A doctrine with some of its numbers changed (a kind's mix or stance one by one). */
export function doctrineWith(base: Doctrine, patch: DoctrinePatch): Doctrine {
  return {
    ...base,
    ...patch,
    mix: { ...base.mix, ...patch.mix },
    stance: { ...base.stance, ...patch.stance },
    airDefence: { ...base.airDefence, ...patch.airDefence },
    aim: { ...base.aim, ...patch.aim },
  };
}

export type DoctrinePatch = Partial<Omit<Doctrine, "mix" | "stance" | "airDefence" | "aim">> & {
  aim?: Partial<Doctrine["aim"]>;
  mix?: Partial<Doctrine["mix"]>;
  stance?: Partial<Doctrine["stance"]>;
  airDefence?: Partial<Doctrine["airDefence"]>;
};

/**
 * A side played by a doctrine:
 * - The army: what its mix wants most, saving for it, nothing resold; air defence first (`airDefence.early`), then
 *   against what flies once identified (one per `perAir` of its worth, `max` at most).
 * - The zones: one spearhead (`spearhead`'s kinds) on the zone that needs it most (one of its own being taken, else
 *   the nearest not its own with the fewest enemies near, kept until taken), the others on the next (`oneZone`: there too).
 * - The units: engage what's in reach, fight their way to their zone otherwise; hurt vehicles go to a supply truck,
 *   artillery sets up within reach of its zone, squads ride.
 *
 * State: only the spearhead's zone, kept from one word to the next (deterministic: the same battle, the same words).
 */
export class DoctrineScript implements SeatScript {
  /** the spearhead's zone (null: not chosen yet) */
  private spearhead: number | null = null;
  private readonly spearKinds: ReadonlySet<ArmataKind>;

  constructor(
    readonly name: string,
    private readonly doctrine: Doctrine,
    private readonly prices: Record<ArmataKind, number>,
  ) {
    this.spearKinds = new Set(doctrine.spearhead);
  }

  commander(input: Float32Array, out: Float32Array): void {
    const { mix, stance, airDefence } = this.doctrine;
    out.fill(0);
    const zones = Array.from({ length: ZONES }, (_, zone) => ({ zone, ...zoneIn(input, zone) })).filter((each) => each.exists);
    const spear = this.chooseSpearhead(zones);
    // the infantry's zone: the next most wanted, not the spearhead's (one zone only: the same)
    const second = this.doctrine.oneZone ? spear : (rank(zones.filter((each) => each.zone !== spear))[0]?.zone ?? spear);
    KINDS.forEach((kind) => {
      const zone = this.spearKinds.has(kind) ? spear : second;
      const base = k(kind) * (ZONES + 1);
      for (let z = 0; z < ZONES; z += 1) out[base + z] = z === zone ? 1 : -1;
      out[base + ZONES] = stance[kind];
      // a kind it can't buy isn't in its mix
      out[BUY_BASE + k(kind)] = Number.isFinite(this.prices[kind]) ? mix[kind] : -1;
    });
    out[COUNTER_OUT] = -1;
    out[RESELL_OUT] = -1;
    // what it buys next: air defence (its early ones; then about one per `perAir` of what flies identified, at most
    // `max`: jets keep coming, and air defence takes no zone), else the kind its mix is shortest of
    const air = input[at("theirs: helicopter worth")]! + input[at("theirs: aircraft worth")]!;
    const ours = input[at("ours: airDefense")]! * 5;
    const airWanted = Math.min(airDefence.max, Math.max(airDefence.early, air > 0 ? Math.ceil(air / airDefence.perAir) : 0));
    const wantAir = Number.isFinite(this.prices.airDefense) && ours < airWanted;
    out[SPEND_OUT] = 1;
    const have = KINDS.map((kind) => Math.round(input[at(`ours: ${kind}`)]! * 5));
    const wanted = wantAir ? "airDefense" : purchaseOf(out, (kind) => Number.isFinite(this.prices[kind]), have)?.kind;
    // said as the buying scores (the seat buys the kind furthest below its share: this one), saved for until it can
    // afford it. The others keep their mix's order, halved: should the seat buy something else after all (the wanted
    // kind not offered to it, or dearer than priced; credits past `SPEND_ANYWAY`), it's the mix's next, not
    // whatever is cheapest (artillery, jets)
    for (const kind of KINDS) out[BUY_BASE + k(kind)] = kind === wanted ? 1 : Number.isFinite(this.prices[kind]) ? mix[kind] * 0.5 - 0.5 : -1;
    const credits = input[at("credits")]! * 1000;
    out[SPEND_OUT] = wanted && credits >= this.prices[wanted] ? 1 : -1;
  }

  private chooseSpearhead(zones: ZoneInput[]): number {
    if (!zones.length) return 1;
    const kept = this.spearhead === null ? undefined : zones.find((each) => each.zone === this.spearhead);
    // ours being taken: there at once
    const threatened = zones.filter((each) => each.owner > 0 && (each.taking < 0 || each.enemiesNear > 0)).sort((a, b) => b.enemiesNear - a.enemiesNear || a.ahead - b.ahead)[0];
    if (threatened) return (this.spearhead = threatened.zone);
    // the zone it's on, until it's ours
    if (kept && kept.owner <= 0) return kept.zone;
    return (this.spearhead = rank(zones)[0]!.zone);
  }

  unit(kind: ArmataKind, input: Float32Array, out: Float32Array): void {
    const doctrine = this.doctrine;
    out.fill(0);
    const get = (name: (typeof UNIT_FEATURES)[number]) => input[unitAt(name)]!;
    const set = (name: (typeof UNIT_OUTPUTS)[number], value: number) => (out[outAt(name)] = value);
    const strength = get("strength");
    const goalKm = get("goal distance");
    const enemyKm = get("enemy distance");
    const seen = enemyKm < FAR_KM;
    const flies = get("enemy flies") > 0;
    const inRange = get("target in range") > 0;
    const hit = get("hit lately") > 0;
    const go = () => set("go", 1);
    const engage = () => set("engage", 1);
    const hold = () => set("hold", 1);
    // smoke when hit and hurt; a hurt vehicle to a supply truck near it
    if (hit && strength < 0.6 && get("smoke ready") > 0) set("smoke", 1);
    if (strength < doctrine.repairBelow && get("supply distance") < 1.2 && kind !== "supply" && kind !== "aircraft") set("repair", 1);
    switch (kind) {
      case "tank":
      case "transport":
        // a carrier with its squad aboard drives on (the seat lets it off at its zone, or with an enemy near)
        if (get("carrying") > 0) go();
        else if (seen && !flies && (inRange || enemyKm < doctrine.engageKm)) engage();
        else if (goalKm < 0.06) hold();
        else go();
        return;
      case "infantry":
        if (get("aboard") > 0) {
          go();
          return;
        }
        // a squad far from its zone rides a carrier near it
        if (goalKm > 0.5 && get("seat distance") < 0.25) set("ride", 1);
        if (inRange && !flies) engage();
        else if (goalKm < 0.05) hold();
        else go();
        return;
      case "airDefense":
        if (seen && flies && inRange) engage();
        else if (goalKm < doctrine.airDefenceKm) hold();
        else go();
        return;
      case "artillery":
        // #945: fires at what's on the ground in its reach (its target as `aim` weighs them), else sets up within reach of
        // its zone
        set("aim near", doctrine.aim.near);
        set("aim group", doctrine.aim.group);
        set("aim soft", doctrine.aim.soft);
        set("aim still", doctrine.aim.still);
        if (seen && !flies && inRange) engage();
        else if (goalKm < doctrine.artilleryKm) hold();
        else go();
        return;
      case "supply": {
        const hurtKm = get("hurt friend distance");
        if (hurtKm < 0.04) hold();
        else if (hurtKm < 1) engage();
        else if (goalKm < 0.35) hold();
        else go();
        return;
      }
      case "helicopter":
      case "aircraft":
        if (seen && !flies) engage();
        else go();
        return;
    }
  }
}

/** #772, the Sentinel: armour first, one spearhead, air defence only once something flies. */
export class SentinelScript extends DoctrineScript {
  constructor(prices: Record<ArmataKind, number>) {
    super("Sentinel", SENTINEL, prices);
  }
}

/** The zones by how much they want the spearhead: not ours first, the fewest enemies near, the nearest. */
function rank(zones: ZoneInput[]): ZoneInput[] {
  const want = (each: ZoneInput) => (each.owner > 0 ? 10 : 0) + each.enemiesNear * 0.5 + each.ahead;
  return [...zones].sort((a, b) => want(a) - want(b) || a.zone - b.zone);
}

/** The scripts by name: each one's doctrine (a fresh script per seat: each keeps its own state). */
export const SCRIPTS: Record<LiteScript, { title: string; doctrine: Doctrine }> = {
  sentinel: { title: "Sentinel", doctrine: SENTINEL },
  phalanx: { title: "Phalanx", doctrine: PHALANX },
  battery: { title: "Battery", doctrine: BATTERY },
  column: { title: "Column", doctrine: COLUMN },
};
export type ScriptName = LiteScript;

export const scriptOf = (name: ScriptName, context: Pick<BattleContext, "units" | "me">): SeatScript =>
  new DoctrineScript(SCRIPTS[name].title, SCRIPTS[name].doctrine, pricesOf(context));
