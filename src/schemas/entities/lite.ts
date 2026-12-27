import { LINK_MODES } from "@/lib/lite/armata/links";
import { z } from "zod";
import { HIDDEN_SIZES } from "@/lib/lite/brain";
import { DEFAULT_CONFIG, DEFAULT_REWARDS, EVAL_SEEDS } from "@/lib/lite/defaults";
import type { RewardWeights } from "@/lib/lite/sim";
import type { GenerationStats, LiteConfig, SavedBest, SavedSlot } from "@/lib/lite/trainer";
import { KINDS, MAX_SEATS, MAX_WEAPONS, type Abilities, type AbilityOverrides, type Roster } from "@/lib/lite/units";
import { ARMATA_KINDS } from "@/lib/lite/armata/kinds";
import { LITE_EXPERTS, LITE_SCRIPTS } from "@/lib/lite/armata/script-names";
import { CONDITIONS_MAX, OTHERWISE_ACTIONS, RULE_ACTIONS, RULE_EXTRAS, RULE_INPUT_KEYS, RULE_SETS_MAX, RULES_MAX, SAY_MAX } from "@/lib/lite/armata/rules";
import { ARMIES, ArmySchema } from "./tnn";
import { UNIT_REWARD_KEYS } from "@/lib/lite/armata/kind-rewards";

/**
 * #469, the lite simulator's saved state: in the browser's storage, and the file "Export" downloads and "Import"
 * reads back. Never sent to the server.
 */

/**
 * 2 (#469): a commander, units that no longer steer: networks of 1 don't fit (their settings are kept).
 * 3 (#470): two armies on a 2 km field with hills: networks of before don't fit, nor their battle length and rewards
 * (a 200 m field's): those start at the defaults, the rest of their settings are kept.
 * 4 (#733): Armata's battles, one network per kind and the commander's, Armata's inputs: networks of before don't fit
 * (their settings are kept). The home page's battle still plays lite's own simulator with saves of 3 (`TinyLiteSaveSchema`).
 * 5 (#733): air defence and supply as kinds, the commander's inputs and outputs laid out anew (threats, counter,
 * resell): networks of 4 don't fit (their settings and rewards are kept).
 * 6: aircraft and the eight-kind commander layout.
 * 7: pilot messages appended to the unit and commander networks. Older players cannot interpret these weights.
 */
export const LITE_SAVE_VERSION = 7;
/** #733: the saves lite's own simulator played (the home page's battle, until it plays Armata too) */
export const TINY_SAVE_VERSION = 3;
/** #767: a save that plays Armata (a commander and one network per kind: after lite's own simulator's) */
export const playsOnArmata = (save: { version: number }) => save.version > TINY_SAVE_VERSION;
/** generations kept in the chart */
export const LITE_HISTORY = 1000;
/** #733: the maps a training on Armata draws from, at most (each one ~7 MB the tab keeps) */
export const LITE_MAX_MAPS = 32;
/** units per side at most (each one a network) */
export const LITE_MAX_UNITS = 24;

const SlotKindSchema = z.enum([...KINDS, "reserve", "commander"]);
const count = z.number().int().min(0).max(LITE_MAX_UNITS);

export const RosterSchema = z
  .object({ infantry: count, tank: count, helicopter: count, transport: count, artillery: count })
  .refine((roster) => Object.values(roster).reduce((sum, value) => sum + value, 0) >= 1, "At least one unit")
  .refine((roster) => Object.values(roster).reduce((sum, value) => sum + value, 0) <= LITE_MAX_UNITS, `At most ${LITE_MAX_UNITS} units`) satisfies z.ZodType<Roster>;

/** #473, a kind's abilities as changed (only what differs from its machine's) */
export const AbilitiesSchema = z
  .object({
    seats: z.number().int().min(0).max(MAX_SEATS),
    rides: z.boolean(),
    captures: z.boolean(),
    air: z.boolean(),
    speed: z.number().positive().max(200),
    hp: z.number().positive().max(1000),
    sight: z.number().min(0).max(20_000),
    weapons: z.array(z.boolean()).max(MAX_WEAPONS),
  })
  .partial() satisfies z.ZodType<Partial<Abilities>>;
const ArmyAbilitiesSchema = z.object(Object.fromEntries(KINDS.map((kind) => [kind, AbilitiesSchema])) as Record<(typeof KINDS)[number], typeof AbilitiesSchema>).partial();
export const AbilityOverridesSchema = z.object({ blue: ArmyAbilitiesSchema, red: ArmyAbilitiesSchema }).partial() satisfies z.ZodType<AbilityOverrides>;

/**
 * The longest battle a training plays, in seconds of fighting: 45 min. Armata's own battle has no clock: it ends when a
 * side's score reaches its `victory_score` (1000) or holds every zone. Holding a majority all along scores it in its
 * `majority_s` (1800 s), but a lead that changes hands takes longer (both sides' scores grow; ~40 min when they're
 * even): #770 stopped at 1800 and still cut those.
 */
export const LITE_DURATION_MAX = 2700;

/** The most generations between evaluations. */
export const LITE_EVAL_EVERY_MAX = 50;

/** The most opponents a pool holds. */
export const LITE_POOL_MAX = 16;

/** A pool's opponent: `ai:easy|medium|hard`, a script's name (`sentinel`, `phalanx`, `battery`), or `save:<uuid>` (networks kept on the server). */
export const PoolEntrySchema = z.string().regex(new RegExp(`^(ai:(easy|medium|hard)|${LITE_SCRIPTS.join("|")}|save:[0-9a-f-]{36})$`), `ai:<level>, ${LITE_SCRIPTS.join(", ")} or save:<id>`);


/** #945, a rule set built on Training's settings card (`armata/rules.ts`): rows read top to bottom, the first that holds decides. */
export const RuleSetSchema = z.object({
  name: z.string().trim().min(1).max(40),
  kinds: z.array(z.enum(ARMATA_KINDS)).min(1).max(ARMATA_KINDS.length),
  rules: z
    .array(
      z.object({
        when: z.array(z.object({ input: z.enum(RULE_INPUT_KEYS), op: z.enum(["<", ">", "="]), value: z.number().finite() })).max(CONDITIONS_MAX),
        then: z.enum(RULE_ACTIONS),
        also: z.array(z.enum(RULE_EXTRAS)).max(RULE_EXTRAS.length).optional(),
        forS: z.number().min(0).max(600).optional(),
        say: z.string().max(SAY_MAX).optional(),
      }),
    )
    .max(RULES_MAX),
  otherwise: z.enum(OTHERWISE_ACTIONS),
  otherwiseSay: z.string().max(SAY_MAX).optional(),
});

export const LiteConfigSchema = z.object({
  population: z.number().int().min(2).max(200).multipleOf(2),
  sigma: z.number().positive().max(2),
  learningRate: z.number().positive().max(1),
  hidden: z
    .number()
    .int()
    .refine((size) => (HIDDEN_SIZES as readonly number[]).includes(size), `One of ${HIDDEN_SIZES.join(", ")}`),
  /** seconds of fighting, up to `LITE_DURATION_MAX` */
  duration: z.number().int().min(10).max(LITE_DURATION_MAX),
  blue: RosterSchema,
  opponent: z.enum(["scripted", "none", "self", "sentinel", "pool"]),
  // a pool's opponents: Armata's AI at a level, the Sentinel, networks kept on the server (saves from before: none)
  pool: z.array(PoolEntrySchema).max(LITE_POOL_MAX).default([]),
  // a pool's battles to the opponents it loses to, the evaluation's cadence and maps, back to the best (saves from before: as then)
  poolFocus: z.boolean().default(DEFAULT_CONFIG.poolFocus),
  // focus: the networks that learn (a kind's or the commander's; none: all; saves from before: all)
  train: z.array(z.enum([...ARMATA_KINDS, "commander"])).max(ARMATA_KINDS.length + 1).default([]),
  // #930, a drill: the least of a kind West's commander keeps (saves from before: none)
  drill: z.partialRecord(z.enum(ARMATA_KINDS), z.number().int().min(0).max(LITE_MAX_UNITS)).default({}),
  // #945, deterministic experts by kind (saves from before: none)
  experts: z.array(z.enum(LITE_EXPERTS)).max(LITE_EXPERTS.length).default([]),
  // #945, rule sets built on Training's settings card (`armata/rules.ts`; saves from before: none)
  ruleSets: z.array(RuleSetSchema).max(RULE_SETS_MAX).default([]),
  evalEvery: z.number().int().min(1).max(LITE_EVAL_EVERY_MAX).default(DEFAULT_CONFIG.evalEvery),
  evalMaps: z.number().int().min(1).max(EVAL_SEEDS.length).default(DEFAULT_CONFIG.evalMaps),
  keepBest: z.boolean().default(DEFAULT_CONFIG.keepBest),
  // self-play (#474): generations between red's copies of the networks
  selfEvery: z.number().int().min(1).max(1000).default(20),
  sameMap: z.boolean(),
  mapSeed: z.number().int().min(0).max(1_000_000_000),
  // fog of war (#469): saves from before it had none, they get it on
  fog: z.boolean().default(true),
  // #470: Armata's credits (saves from before them get them)
  economy: z.boolean().default(true),
  // each army's machines as changed (#473): saves from before, as they were
  units: AbilityOverridesSchema.default({}),
  // #733, on Armata: the built-in AI's level, and the maps training draws from
  difficulty: z.enum(["easy", "medium", "hard"]).default(DEFAULT_CONFIG.difficulty),
  maps: z.number().int().min(1).max(LITE_MAX_MAPS).default(DEFAULT_CONFIG.maps),
  funding: z.enum(["armata", "equal"]).default(DEFAULT_CONFIG.funding),
  // (#945: Armata's engine alone; a save's `sim`, Lite Sim's included, is left out as it's read)
  // #733: Armata's map size (saves from before: small, the only one then)
  // #945: "mixed", each map its own size (by its seed)
  mapSize: z.enum(["small", "medium", "large", "mixed"]).default(DEFAULT_CONFIG.mapSize),
  // #733: a kind's units to one zone, or split across them (saves from before: one)
  links: z.enum(LINK_MODES).default(DEFAULT_CONFIG.links),
  filterRequests: z.boolean().default(DEFAULT_CONFIG.filterRequests),
  zones: z.enum(["one", "split"]).default(DEFAULT_CONFIG.zones),
  // #945: the armies West plays (saves from before: US, the only one then)
  armies: z.array(ArmySchema).min(1).max(ARMIES.length).default(DEFAULT_CONFIG.armies),
}) satisfies z.ZodType<LiteConfig>;

const weight = z.number().min(-1000).max(1000);
// saves from before a weight had none: it starts at its default (and one no longer used is dropped)
export const RewardWeightsSchema = z.object({
  damage: weight.default(DEFAULT_REWARDS.damage),
  kill: weight.default(DEFAULT_REWARDS.kill),
  death: weight.default(DEFAULT_REWARDS.death),
  follow: weight.default(DEFAULT_REWARDS.follow),
  seeOne: weight.default(DEFAULT_REWARDS.seeOne),
  seeMany: weight.default(DEFAULT_REWARDS.seeMany),
  steady: weight.default(DEFAULT_REWARDS.steady),
  // #930, the standoff: saves from before them have them off, as they trained (a new training's: DEFAULT_REWARDS')
  exposed: weight.default(0),
  fire: weight.default(0),
  cover: weight.default(DEFAULT_REWARDS.cover),
  loiter: weight.default(DEFAULT_REWARDS.loiter),
  support: weight.default(DEFAULT_REWARDS.support),
  take: weight.default(DEFAULT_REWARDS.take),
  counter: weight.default(DEFAULT_REWARDS.counter),
  resupply: weight.default(DEFAULT_REWARDS.resupply),
  score: weight.default(DEFAULT_REWARDS.score),
  win: weight.default(DEFAULT_REWARDS.win),
  teamWin: weight.default(DEFAULT_REWARDS.teamWin),
  capture: weight.default(DEFAULT_REWARDS.capture),
  zoneLost: weight.default(DEFAULT_REWARDS.zoneLost),
  teamKill: weight.default(DEFAULT_REWARDS.teamKill),
  armourKill: weight.default(DEFAULT_REWARDS.armourKill),
  teamLoss: weight.default(DEFAULT_REWARDS.teamLoss),
  teamZone: weight.default(DEFAULT_REWARDS.teamZone),
  majority: weight.default(DEFAULT_REWARDS.majority),
  // #733: a kind's own unit rewards over the shared ones (saves from before: none)
  byKind: z
    .partialRecord(z.enum(ARMATA_KINDS), z.partialRecord(z.enum(UNIT_REWARD_KEYS), weight))
    .optional(),
}) satisfies z.ZodType<RewardWeights>;

export const SavedSlotSchema = z.object({ kind: SlotKindSchema, params: z.array(z.number()).max(100_000) }) satisfies z.ZodType<SavedSlot>;

const stat = z.number();
const tally = z.object({ wins: z.number().int().min(0), maps: z.number().int().min(0) });
export const GenerationStatsSchema = z.object({
  generation: z.number().int().min(0),
  meanReward: stat,
  evalReward: stat,
  commanderReward: stat,
  scoreBlue: stat,
  scoreRed: stat,
  zonesBlue: stat,
  zonesRed: stat,
  aliveBlue: stat,
  aliveRed: stat,
  wins: z.number().int().min(0),
  maps: z.number().int().min(0),
  against: z.record(z.string(), tally).optional(),
  slots: z.array(z.object({ kind: SlotKindSchema, reward: stat })),
  // #930: the evaluation's battles by kind, a battle's mean (rounds fired, seconds exposed, units lost); before: none
  conduct: z.partialRecord(z.enum(ARMATA_KINDS), z.object({ fired: stat, aimed: stat, exposedS: stat, lost: stat })).optional(),
  // (in the order the lead says them: a save read back writes the same)
  judged: z.number().int().min(0).optional(),
  reverted: z.number().int().min(0).optional(),
  trained: z.record(z.string(), tally).optional(),
  best: z.object({ generation: z.number().int().min(0), wins: z.number().int().min(0), maps: z.number().int().min(0) }).optional(),
  ms: stat,
}) satisfies z.ZodType<GenerationStats>;

/**
 * The best networks so far, kept as they're found (a reload no longer loses them): their evaluation's numbers, what it
 * was (`key`: its maps and opponents; another one starts the best over) and their weights.
 */
export const SavedBestSchema = z.object({
  key: z.string().max(50_000),
  generation: z.number().int().min(0),
  wins: z.number().int().min(0),
  maps: z.number().int().min(0),
  slots: z.array(SavedSlotSchema).max(LITE_MAX_UNITS + 1),
}) satisfies z.ZodType<SavedBest>;

const saveOf = <V extends number>(version: V) =>
  z.object({
    version: z.literal(version),
    config: LiteConfigSchema,
    rewards: RewardWeightsSchema,
    generation: z.number().int().min(0),
    // the units' and the commander's
    slots: z.array(SavedSlotSchema).max(LITE_MAX_UNITS + 1),
    history: z.array(GenerationStatsSchema).max(LITE_HISTORY),
  });

/** #733: a save of lite's own simulator (version 3), as the home page's battle still plays it. */
export const TinyLiteSaveSchema = saveOf(TINY_SAVE_VERSION);
export type TinyLiteSave = z.output<typeof TinyLiteSaveSchema>;

export const CurrentLiteSaveSchema = z.object({
  version: z.literal(LITE_SAVE_VERSION),
  config: LiteConfigSchema,
  rewards: RewardWeightsSchema,
  generation: z.number().int().min(0),
  // the units' and the commander's
  slots: z.array(SavedSlotSchema).max(LITE_MAX_UNITS + 1),
  history: z.array(GenerationStatsSchema).max(LITE_HISTORY),
  // the best networks so far (saves from before them: none)
  best: SavedBestSchema.optional(),
});

/** A save from before the armies: its settings kept but the battle length, its rewards at the defaults, its networks (and their chart) gone. */
const EarlierSaveSchema = z
  .object({ version: z.union([z.literal(1), z.literal(2)]), config: LiteConfigSchema })
  .transform(({ config }) => ({ version: LITE_SAVE_VERSION, config: { ...config, duration: DEFAULT_CONFIG.duration }, rewards: DEFAULT_REWARDS, generation: 0, slots: [], history: [] }) as z.output<typeof CurrentLiteSaveSchema>);

/** #733: a save of lite's own simulator: its settings and rewards kept, its networks (another simulator's inputs) and their chart gone. */
const TinyToArmataSchema = TinyLiteSaveSchema.transform(
  ({ config, rewards }) => ({ version: LITE_SAVE_VERSION, config, rewards, generation: 0, slots: [], history: [] }) as z.output<typeof CurrentLiteSaveSchema>,
);

/** #733: a save of Armata's battles from before air defence and supply (4): its settings and rewards kept, its networks fresh. */
const FiveKindsSchema = saveOf(4).transform(
  ({ config, rewards }) => ({ version: LITE_SAVE_VERSION, config, rewards, generation: 0, slots: [], history: [] }) as z.output<typeof CurrentLiteSaveSchema>,
);

/**
 * #733: a save from before aircraft (5): its settings, rewards, chart and seven units' networks kept (aircraft is the
 * eighth kind, its network fresh). Not its commander's: its inputs and outputs grew by a kind in mid-layout, and a
 * network fitted by size would read every weight after them against another feature; it starts fresh.
 */
const SevenKindsSchema = saveOf(5).transform(
  (save) => ({ ...save, version: LITE_SAVE_VERSION, slots: save.slots.filter((slot) => slot.kind !== "commander") }) as z.output<typeof CurrentLiteSaveSchema>,
);

// Version 6 keeps its chart, best and weights. createSlots fits the old layers at load time.
const BeforeLinksSchema = CurrentLiteSaveSchema.extend({ version: z.literal(6) }).transform((save) => ({ ...save, version: LITE_SAVE_VERSION as typeof LITE_SAVE_VERSION }));

export const LiteSaveSchema = z.union([CurrentLiteSaveSchema, BeforeLinksSchema, SevenKindsSchema, FiveKindsSchema, TinyToArmataSchema, EarlierSaveSchema]);
export type LiteSave = z.output<typeof LiteSaveSchema>;
