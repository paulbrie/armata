import { z } from "zod";
import { IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
import { AI_DIFFICULTIES, TRAINING_RUNNERS, TRAINING_STATUSES } from "@/schemas/common/armata";

export { AI_DIFFICULTIES, TRAINING_RUNNERS, TRAINING_STATUSES } from "@/schemas/common/armata";

/**
 * Tiny neural networks (knowledge/tnn.md): a training's settings and progress, and the networks kept from
 * trainings. The trainer (`npm run trainer`) plays the games on Armata's simulation; these are what the lab
 * page and the agents page see.
 */

export const TrainingStatusSchema = z.enum(TRAINING_STATUSES);
export type TrainingStatus = z.output<typeof TrainingStatusSchema>;

/** server: `npm run trainer` plays it; browser: a lab page plays it on the person's own computer (knowledge/tnn.md) */
export const TrainingRunnerSchema = z.enum(TRAINING_RUNNERS);
export type TrainingRunner = z.output<typeof TrainingRunnerSchema>;

/** The built-in AI's level, red's in a training's games (#413). */
export const AiDifficultySchema = z.enum(AI_DIFFICULTIES, { error: "Pick easy, medium or hard" });
/** #733, Armata's map sizes: small (1.8 km, 3 zones), medium (2.4 km, 5), large (3 km, 7) */
export const MAP_SIZES = ["small", "medium", "large"] as const;
export const MapSizeSchema = z.enum(MAP_SIZES, { error: "Pick small, medium or large" });
export type MapSize = z.output<typeof MapSizeSchema>;
/** #945, the armies our side can play in Armata (its faction: each has a machine of every kind, `VARIANTS`) */
export const ARMIES = ["us", "europe", "eastern"] as const;
export const ArmySchema = z.enum(ARMIES, { error: "Pick us, europe or eastern" });
export type Army = z.output<typeof ArmySchema>;
export type AiDifficulty = z.output<typeof AiDifficultySchema>;
/** What the Lab's form offers: the game's own default (the trainings before #413 played easy, as they still do). */
export const NEW_TRAINING_DIFFICULTY: AiDifficulty = "medium";

export const TnnNameSchema = z
  .string({ error: "Name is required" })
  .trim()
  .min(1, { error: "Name is required" })
  .max(80, { error: "Name is too long (80 characters max)" });

/** A map's seed: a whole number, as a string of digits (Armata's `map.seed`). */
export const MapSeedSchema = z.string().trim().regex(/^\d{1,19}$/, { error: "A map seed is a whole number" });

const whole = (label: string, min: number, max: number) =>
  z.coerce
    .number({ error: `Enter ${label}` })
    .int({ error: "A whole number" })
    .min(min, { error: `At least ${min}` })
    .max(max, { error: `At most ${max}` });
const decimal = (label: string, min: number, max: number) =>
  z.coerce
    .number({ error: `Enter ${label}` })
    .min(min, { error: `At least ${min}` })
    .max(max, { error: `At most ${max}` });

/**
 * A battle ends by itself (its rules: victory_score 1000, majority_s 1800, preparation_s 60): a whole game is up to
 * ~31 minutes. `maxS` cuts it sooner (a cut game scores its lead, not a win or a loss).
 */
export const WHOLE_GAME_S = 1860;
export const MAX_GAME_S = 3600;
/** The server's default cut: the command line replays the battle on every decision (knowledge/tnn.md). */
export const SERVER_GAME_S = 300;
/** A training's most generations, all told (a resume adds to what it has played). */
export const MAX_GENERATIONS = 1000;

/** How a training trains: the network's size, the evolution's settings, the games it plays. */
export const TrainingConfigSchema = z.object({
  /** hidden units (0: inputs straight to outputs) */
  hidden: whole("a size", 0, 16).default(6),
  /** variations a generation (pairs of opposite nudges) */
  pop: whole("a number", 2, 32)
    .refine((value) => value % 2 === 0, { error: "An even number (pairs of opposite nudges)" })
    .default(8),
  sigma: decimal("the nudges' size", 0.01, 2).default(0.3),
  lr: decimal("a step", 0.001, 1).default(0.1),
  /** maps each variation plays a generation (8: a pool of 8 played whole by every variation) */
  // up to 16 (#416): with a version 5 network, 8 games a variation are too few to tell a better one from luck
  maps: whole("a number", 1, 16).default(1),
  generations: whole("a number", 1, MAX_GENERATIONS).default(30),
  /** a game: decide every n seconds of battle, cut after maxS seconds (preparation included) */
  decideEveryS: whole("seconds", 5, 120).default(20),
  /** default: a whole battle; one decided sooner ends sooner (the Lab's form uses SERVER_GAME_S on the server) */
  maxS: whole("seconds", 90, MAX_GAME_S).default(WHOLE_GAME_S),
  /** the built-in AI's level; absent (a training before #413): easy, what its maps were made with */
  difficulty: AiDifficultySchema.default("easy"),
  /** games played at once (each a little over a core) */
  parallel: whole("a number", 1, 16).default(6),
  /**
   * the maps a generation draws from, and the exam's (fixed) maps. An exam picks the kept network, and a game's
   * outcome flips with small changes in play, so 8 maps are too few to choose by (#416): up to 32.
   */
  mapPool: z.array(MapSeedSchema).min(1, { error: "At least one map" }).max(48).default(["1", "2", "3", "4", "5", "6"]),
  examMaps: z.array(MapSeedSchema).min(1, { error: "At least one map" }).max(32).default(["101", "102"]),
  /** the training's dice */
  seed: whole("a number", 0, 2_147_483_647).default(1),
  /**
   * how its networks read their outputs (tnn/features.ts `INPUT_VERSION`; absent: the current one). A training from an
   * older network keeps that network's reading this way, so it trains (and keeps) what was tested: version 4 reads
   * `dear` otherwise than 3. Only a version with the current outputs (tnnService checks it).
   */
  version: whole("a version", 1, 99).optional(),
  /**
   * a kept network every map is also played against (#416): each map of the pool and the exam is then three games,
   * against the built-in AI and a duel against this network on each side ("101", "101@blue", "101@red"). A browser
   * training only (a duel is played in the tab).
   */
  rival: UuidSchema.optional(),
  /**
   * with a rival: how many of a pool map's games are against the built-in AI for its two duels (absent: 1). T6 (#416),
   * a third against the AI, beat its rival 71/100 but fell to 64/98 against the hard AI (the rival: 77): 2 is half.
   * The exam stays one of each.
   */
  aiWeight: whole("a number", 1, 4).optional(),
});
export type TrainingConfig = z.output<typeof TrainingConfigSchema>;
export type TrainingConfigInput = z.input<typeof TrainingConfigSchema>;

export const ExamSchema = z.object({
  games: z.number().int(),
  wins: z.number().int(),
  losses: z.number().int(),
  lead: z.number(),
  fitness: z.number(),
  /** the games' average length in battle seconds (older lines have none) */
  battleS: z.number().optional(),
});
export type Exam = z.output<typeof ExamSchema>;

/** One generation, as the chart draws it. */
export const GenerationLineSchema = z.object({
  gen: z.number().int(),
  exam: ExamSchema,
  mean: z.number(),
  top: z.number(),
  /** wall-clock seconds the generation took (its games and its exam) */
  seconds: z.number(),
  /** the variations' games' average length in battle seconds (older lines have none) */
  battleS: z.number().optional(),
});
export type GenerationLine = z.output<typeof GenerationLineSchema>;

/** The generation under way. */
export const TrainingProgressSchema = z.object({
  gen: z.number().int(),
  played: z.number().int(),
  games: z.number().int(),
  /** the last game: its map, how it ended, how long it took */
  last: z
    .object({ seed: z.string(), us: z.number(), them: z.number(), result: z.string().nullable(), seconds: z.number() })
    .nullable(),
});
export type TrainingProgress = z.output<typeof TrainingProgressSchema>;

export const PublicTrainingSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  status: TrainingStatusSchema,
  runner: TrainingRunnerSchema,
  /** a browser training: until when the tab playing it holds it (past it, no tab is playing it) */
  leaseUntil: IsoDateTimeSchema.nullable(),
  config: TrainingConfigSchema,
  fromNetworkId: UuidSchema.nullable(),
  generation: z.number().int(),
  best: z.object({ gen: z.number().int(), exam: ExamSchema }).nullable(),
  history: z.array(GenerationLineSchema),
  progress: TrainingProgressSchema.nullable(),
  error: z.string().nullable(),
  /** the networks kept from it */
  networkIds: z.array(UuidSchema),
  createdAt: IsoDateTimeSchema,
  startedAt: IsoDateTimeSchema.nullable(),
  finishedAt: IsoDateTimeSchema.nullable(),
  updatedAt: IsoDateTimeSchema,
});
export type PublicTraining = z.output<typeof PublicTrainingSchema>;

export const CreateTrainingInputSchema = z.object({
  name: TnnNameSchema,
  config: TrainingConfigSchema,
  /** carry on from a kept network (its size wins over `config.hidden`) */
  fromNetworkId: UuidSchema.nullable().optional(),
  /** who plays it; unset: the server where it trains (SERVER_TRAINING), else a browser tab (#456) */
  runner: TrainingRunnerSchema.optional(),
});
export type CreateTrainingInput = z.input<typeof CreateTrainingInputSchema>;

/** stop: after the game under way; resume: a stopped (or finished, with more generations) training goes on. */
export const TrainingActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("stop") }),
  /** `runner`: carry it on elsewhere (a server training in a browser, or back) */
  z.object({ action: z.literal("resume"), generations: whole("a number", 1, MAX_GENERATIONS).optional(), runner: TrainingRunnerSchema.optional() }),
  z.object({ action: z.literal("keep"), name: TnnNameSchema }),
]);
export type TrainingAction = z.input<typeof TrainingActionSchema>;

/** The Lab's "train n more generations" field, under the training's room left (`MAX_GENERATIONS` all told). */
export const moreGenerationsFormSchema = (played: number) =>
  z.object({ generations: whole("a number", 1, Math.max(1, MAX_GENERATIONS - played)) });
export type MoreGenerationsForm = z.input<ReturnType<typeof moreGenerationsFormSchema>>;

export const PublicNetworkSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  hidden: z.number().int(),
  inputVersion: z.number().int(),
  weights: z.array(z.number()),
  trainingId: UuidSchema.nullable(),
  generation: z.number().int().nullable(),
  exam: ExamSchema.nullable(),
  /** since when it is on the public /networks page (null: private) */
  exposedAt: IsoDateTimeSchema.nullable(),
  /** #914: /networks says its owner trained it (no: shown without their name, from before #910 or by an admin) */
  named: z.boolean().optional(),
  createdAt: IsoDateTimeSchema,
});
export type PublicNetwork = z.output<typeof PublicNetworkSchema>;

export const RenameNetworkInputSchema = z.object({ name: TnnNameSchema });
export type RenameNetworkInput = z.input<typeof RenameNetworkInputSchema>;

/** Show a network on the public /networks page, or take it off (#416). */
export const ExposeNetworkInputSchema = z.object({ exposed: z.boolean() });
export type ExposeNetworkInput = z.input<typeof ExposeNetworkInputSchema>;

// --- the public /networks page (#416): networks their owners expose, for anyone to download and run ---------

/**
 * A network as the public list shows it: what it is and how it did, not its weights (the file has them), and who
 * trained it (#910: their name, as Google gave it; never their email nor their account).
 */
export const ExposedNetworkSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  hidden: z.number().int(),
  inputVersion: z.number().int(),
  weightCount: z.number().int(),
  generation: z.number().int().nullable(),
  exam: ExamSchema.nullable(),
  exposedAt: IsoDateTimeSchema,
  /** #910: who trained it (their name; null: none known) */
  trainedBy: z.string().nullable().default(null),
});
export type ExposedNetwork = z.output<typeof ExposedNetworkSchema>;

export const NETWORK_FILE_FORMAT = "armata-tnn-network";

const NetworkIoSchema = z.object({ id: z.string(), name: z.string(), hint: z.string() });

/**
 * A network as a file (GET /api/public/networks/:id): everything `armata-tnn.mjs` needs to play it, and what a
 * reader needs to understand it. The weights are in `layout`'s order (src/lib/armata/tnn/net.ts).
 */
export const NetworkFileSchema = z.object({
  format: z.literal(NETWORK_FILE_FORMAT),
  formatVersion: z.literal(1),
  id: UuidSchema,
  name: z.string(),
  /** the inputs' version (src/lib/armata/tnn/features.ts): what it reads, and how its outputs are read */
  inputVersion: z.number().int(),
  hidden: z.number().int(),
  inputs: z.array(NetworkIoSchema),
  outputs: z.array(NetworkIoSchema),
  layout: z.string(),
  weights: z.array(z.number()),
  /** how often it decides, in seconds of battle (as it was trained) */
  decideEveryS: z.number(),
  exam: ExamSchema.nullable(),
  exposedAt: IsoDateTimeSchema,
});
export type NetworkFile = z.output<typeof NetworkFileSchema>;

// --- a browser playing a training (the lab page: POST /api/trainings/:id/claim, /run) ----------------------

const WeightsSchema = z.array(z.number()).max(4096);

/** The evolution's whole state (lib/armata/tnn/es.ts EsState), as a browser saves it after each generation. */
export const EsStateSchema = z.object({
  w: WeightsSchema,
  m: WeightsSchema,
  v: WeightsSchema,
  k: z.number().int().min(0),
  gen: z.number().int().min(0),
  rnd: z.number().int().min(0).max(0xffffffff),
  best: z.object({ w: WeightsSchema, exam: ExamSchema, gen: z.number().int().min(0) }).nullable(),
  since: z.number().int().min(0),
});

/** What a browser needs to play a training it claimed: the lease it holds it by, and where to start from. */
export const TrainingRunSchema = z.object({
  leaseId: UuidSchema,
  leaseUntil: IsoDateTimeSchema,
  config: TrainingConfigSchema,
  /** carried on from (null: a first start) */
  state: EsStateSchema.nullable(),
  /** a kept network to start from (when there is no state yet) */
  from: WeightsSchema.nullable(),
});
export type TrainingRun = z.output<typeof TrainingRunSchema>;

/** The browser's reports, each under its lease (and renewing it). */
export const TrainingReportSchema = z.discriminatedUnion("op", [
  /** still here: renews the lease, answers the status (a person may have asked it to stop) */
  z.object({ op: z.literal("status"), leaseId: UuidSchema }),
  z.object({ op: z.literal("start"), leaseId: UuidSchema, state: EsStateSchema }),
  z.object({ op: z.literal("generation"), leaseId: UuidSchema, state: EsStateSchema, line: GenerationLineSchema }),
  z.object({ op: z.literal("progress"), leaseId: UuidSchema, progress: TrainingProgressSchema.nullable() }),
  z.object({
    op: z.literal("end"),
    leaseId: UuidSchema,
    status: z.enum(["stopped", "finished", "failed"]),
    error: z.string().max(1000).nullable().default(null),
  }),
  /** the tab is going (or its trainer was interrupted): back in the queue, carried on from its last generation */
  z.object({ op: z.literal("release"), leaseId: UuidSchema }),
]);
export type TrainingReport = z.input<typeof TrainingReportSchema>;

/** /lab's "Watch a game" form (#411): a kept network on a map (the movie plays in this browser). */
export const WatchGameFormSchema = z.object({
  networkId: z.string().min(1, { error: "Pick a network" }),
  seed: MapSeedSchema,
  difficulty: AiDifficultySchema,
});
export type WatchGameForm = z.input<typeof WatchGameFormSchema>;
