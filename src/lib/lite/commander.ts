import { forward, type NetShape } from "./brain";
import { ECONOMY, incomePerMinute } from "./economy";
import { buy, canBuy, DT, enemyOf, fieldedCount, fieldedValue, knownEnemies, onField, sees, statsOf, type Order, type World } from "./sim";
import { KINDS, type Side, type UnitKind } from "./units";

/**
 * #469, a side's commander: one network over the whole battle as its side sees it (fog of war), every few seconds an
 * order for each kind of unit: which zone to go to (the highest of its three scores) and a stance, −1 survival … +1
 * attack (tanh). Units weigh what they earn by it (`sim.ts`) and see it among their inputs; the simulator finds them
 * the way. Its own reward is the battle's: enemies destroyed, its own lost, zones held (`teamKill`, `teamLoss`,
 * `teamZone`).
 * #470, with Armata's credits (`economy.ts`): it also sees its credits, its income, its army's worth, and the enemy
 * units it knows of (seen once and not destroyed, by kind: what it has to answer), and decides what to buy: a score
 * for each kind and whether to buy now or save; it buys the kind it scores highest among those it can afford.
 */

/** Seconds between a commander's orders */
export const COMMAND_EVERY_S = 5;
export const COMMAND_STEPS = Math.round(COMMAND_EVERY_S / DT);

/** The zones, west to east (the map places one in each third of its width). */
export const ZONE_NAMES = ["west", "middle", "east"] as const;

export const COMMANDER_FEATURES = [
  "bias",
  "time",
  ...ZONE_NAMES.flatMap((zone) => [`${zone} owner`, `${zone} progress`, `${zone} ours in it`, `${zone} enemies near`, `${zone} distance`]),
  ...KINDS.map((kind) => `${kind}s left`),
  ...KINDS.map((kind) => `${kind}s seen`),
  "enemies seen",
  "enemies destroyed",
  "our hp",
  // #470: the economy (added at the end: a network from before gets a 0 weight for them)
  "credits",
  "income",
  "our army's worth",
  "our units / cap",
  ...KINDS.map((kind) => `${kind}s known`),
  "known enemy worth",
] as const;

export const COMMANDER_OUTPUT_NAMES = [
  ...KINDS.flatMap((kind) => [...ZONE_NAMES.map((zone) => `${kind} → ${zone}`), `${kind} stance`]),
  // #470: what to buy (a score per kind) and whether to buy now (> 0) or save
  ...KINDS.map((kind) => `buy ${kind}`),
  "spend",
];
/** where the buying outputs start */
export const BUY_OUTPUTS = KINDS.length * (ZONE_NAMES.length + 1);
export const COMMANDER_NET: NetShape = { inputs: COMMANDER_FEATURES.length, outputs: COMMANDER_OUTPUT_NAMES.length };

const SCALE = 1000;

/** Fills `out` (length COMMANDER_NET.inputs) with the battle as `side` sees it. */
export function commanderFeatures(world: World, side: Side, out: Float32Array) {
  let index = 0;
  const put = (value: number) => {
    out[index] = value;
    index += 1;
  };
  const sign = side === "blue" ? 1 : -1;
  const enemy = enemyOf(side);
  // (reinforcements not bought yet aren't there)
  const ours = world.units.filter((unit) => unit.side === side && !unit.reserve);
  const theirs = world.units.filter((unit) => unit.side === enemy && !unit.reserve);
  const seen = theirs.filter((unit) => onField(unit) && sees(world, side, unit));
  const standing = ours.filter(onField);
  const cx = standing.reduce((sum, unit) => sum + unit.x, 0) / Math.max(1, standing.length);
  const cz = standing.reduce((sum, unit) => sum + unit.z, 0) / Math.max(1, standing.length);

  put(1);
  put(world.time / world.duration);
  for (let z = 0; z < ZONE_NAMES.length; z += 1) {
    const zone = world.zones[z];
    if (!zone) {
      for (let i = 0; i < 5; i += 1) put(0);
      continue;
    }
    put(zone.owner ? (zone.owner === side ? 1 : -1) : 0);
    put(zone.progress * sign);
    put(standing.filter((unit) => statsOf(unit).captures && Math.hypot(unit.x - zone.x, unit.z - zone.z) <= zone.r).length / 5);
    put(seen.filter((unit) => Math.hypot(unit.x - zone.x, unit.z - zone.z) <= zone.r + 250).length / 5);
    put(standing.length ? Math.hypot(zone.x - cx, zone.z - cz) / SCALE : 2);
  }
  for (const kind of KINDS) {
    const all = ours.filter((unit) => unit.kind === kind);
    put(all.length ? all.filter((unit) => unit.alive).length / all.length : 0);
  }
  for (const kind of KINDS) put(seen.filter((unit) => unit.kind === kind).length / 5);
  put(seen.length / 10);
  put(theirs.length ? theirs.filter((unit) => !unit.alive).length / theirs.length : 0);
  const hp = ours.reduce((sum, unit) => sum + Math.max(0, unit.hp), 0);
  const full = ours.reduce((sum, unit) => sum + statsOf(unit).hp, 0);
  put(full ? hp / full : 0);
  const value = fieldedValue(world, side);
  put(world.credits[side] / 1000);
  put(world.economy ? incomePerMinute(value, fieldedValue(world, enemy)) / ECONOMY.creditsPerMinute : 0);
  put(value / 2500);
  put(fieldedCount(world, side) / ECONOMY.maxUnits);
  const known = knownEnemies(world, side);
  for (const count of known.byKind) put(count / 5);
  put(known.value / 2500);
}

/** What the commander's outputs buy now: the kind it scores highest among those its side can buy, when it spends (null: it saves, or can't). */
export function purchaseOf(world: World, side: Side, out: ArrayLike<number>): UnitKind | null {
  if (!world.economy || out[BUY_OUTPUTS + KINDS.length]! <= 0) return null;
  let best: UnitKind | null = null;
  let bestScore = -Infinity;
  KINDS.forEach((kind, k) => {
    if (!canBuy(world, side, kind)) return;
    const score = out[BUY_OUTPUTS + k]!;
    if (score > bestScore) {
      best = kind;
      bestScore = score;
    }
  });
  return best;
}

/** What East buys against each kind it knows of. */
export const SCRIPTED_ANSWER: Record<UnitKind, UnitKind> = { tank: "tank", transport: "tank", infantry: "transport", helicopter: "infantry", artillery: "helicopter" };

/**
 * What East buys (its plain rules, #470): an answer to the enemy it knows of that's worth the most (tanks against
 * armour, IFVs against infantry, squads with Igla against helicopters, helicopters against howitzers); tanks before
 * it has seen anything. One a decision, when it has the credits.
 */
export function scriptedPurchase(world: World, side: Side): UnitKind | null {
  if (!world.economy) return null;
  const known = knownEnemies(world, side);
  let threat: UnitKind | null = null;
  let worth = 0;
  KINDS.forEach((kind, k) => {
    const value = known.byKind[k]! * world.army[enemyOf(side)][kind].cost;
    if (value > worth) {
      threat = kind;
      worth = value;
    }
  });
  const kind = threat ? SCRIPTED_ANSWER[threat] : "tank";
  return canBuy(world, side, kind) ? kind : null;
}

/** The commander's outputs as orders, by kind: the zone with the highest score, the stance as it is. */
export function ordersOf(out: ArrayLike<number>, zones: number = ZONE_NAMES.length): Order[] {
  const per = ZONE_NAMES.length + 1;
  return KINDS.map((_, k) => {
    let zone = 0;
    for (let z = 1; z < Math.min(zones, ZONE_NAMES.length); z += 1) if (out[k * per + z]! > out[k * per + zone]!) zone = z;
    return { zone, stance: out[k * per + ZONE_NAMES.length]! };
  });
}

/**
 * A commander's network decides (the buffers reused from call to call): its side's orders, and (#470) the unit it
 * buys now, bought (null: none).
 */
export function createCommanderRunner(hidden: number) {
  const input = new Float32Array(COMMANDER_NET.inputs);
  const scratch = new Float32Array(hidden);
  const out = new Float32Array(COMMANDER_NET.outputs);
  return (world: World, side: Side, params: Float32Array): { orders: Order[]; bought: UnitKind | null } => {
    commanderFeatures(world, side, input);
    forward(params, hidden, input, scratch, out);
    const orders = ordersOf(out, world.zones.length);
    const kind = purchaseOf(world, side, out);
    return { orders, bought: kind && buy(world, side, kind) ? kind : null };
  };
}

/** Whether this step is one where commanders give their orders (the first, then every COMMAND_EVERY_S). */
export const commandsNow = (world: World) => Math.round(world.time / DT) % COMMAND_STEPS === 0;
