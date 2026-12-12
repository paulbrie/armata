import { z } from "zod";
import { IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
import { AiDifficultySchema, CreateTrainingInputSchema, MapSeedSchema, MAX_GAME_S, MAX_GENERATIONS, TnnNameSchema } from "@/schemas/entities/tnn";

/**
 * The lab's bridge (#415, knowledge/tnn.md "The bridge"): a /lab tab paired with an agent, which then works in it
 * (the person's computer plays the trainings and tests it asks for). The tab shows a one-use code; the agent claims
 * it and gets a token; its commands either run on the server as the tab's person (the trainings, the networks) or
 * go to the tab (its state, its cores, a test of a network), and every one of them shows in the tab's log.
 */

/** A code's characters: no 0/O, 1/I (32 of them: 8 characters are 40 bits). */
export const BRIDGE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** How long a code can be claimed. */
export const BRIDGE_CODE_MS = 10 * 60 * 1000;
/** Pairings a person has open at most (one more closes the one used the longest ago). */
export const MAX_BRIDGES = 4;
/** What an agent token starts with (to tell it from an extension token). */
export const BRIDGE_TOKEN_PREFIX = "alb_";

/** A code as typed: any case, the dash or spaces optional ("k7qf 2m9x" is K7QF-2M9X). */
export const BridgeCodeSchema = z
  .string({ error: "A code is required" })
  .transform((value) => value.toUpperCase().replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/, { error: "A code is 8 letters and digits, such as K7QF-2M9X" }));

export const BridgeAgentNameSchema = z
  .string()
  .transform((value) => value.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 60))
  .pipe(z.string().min(1, { error: "A name is required" }));

export const BridgeTokenSchema = z.string().regex(/^alb_[A-Za-z0-9_-]{43}$/);

export const PublicLabBridgeSchema = z.object({
  id: UuidSchema,
  /** the agent that claimed it (as it named itself), null until then */
  agent: z.string().nullable(),
  claimedAt: IsoDateTimeSchema.nullable(),
  /** until claimed: when its code stops working */
  codeExpiresAt: IsoDateTimeSchema.nullable(),
  closed: z.boolean(),
  createdAt: IsoDateTimeSchema,
});
export type PublicLabBridge = z.output<typeof PublicLabBridgeSchema>;

const seconds = (label: string, min: number, max: number) =>
  z.coerce.number({ error: `${label}: a number` }).int({ error: `${label}: whole seconds` }).min(min).max(max);

/**
 * Nudges to a network's outputs for a test or a watch (#416): output id (policy.ts `OUTPUTS`, "dear", "group"...) →
 * what is added to its bias. A quick "what if it bought dearer units" without training.
 */
export const OutputTweakSchema = z.record(z.string().regex(/^[a-z0-9.]{1,20}$/), z.number().min(-10).max(10));
export type OutputTweak = z.output<typeof OutputTweakSchema>;

/**
 * A what-if rule on top of a network for a test or a watch (#416, lib/armata/tnn/hold.ts): once the enemies seen are
 * `ratio` times our units, or we lead by `lead` points, the whole army holds one objective of ours.
 */
export const HoldRuleSchema = z
  .object({
    ratio: z.number().min(0.25).max(20).optional(),
    lead: z.number().int().min(0).max(1000).optional(),
  })
  .refine((rule) => rule.ratio !== undefined || rule.lead !== undefined, { error: "A ratio, a lead, or both" });
export type HoldRuleInput = z.output<typeof HoldRuleSchema>;

/**
 * What-ifs on how the army is placed, for a test or a watch (#416, lib/armata/tnn/policy.ts `PlayOptions`): `spread`,
 * each unit to a spot of its own at an objective; `guard`, at most so many units at a quiet objective of ours.
 */
export const PlayOptionsSchema = z
  .object({
    spread: z.boolean().optional(),
    guard: z.number().int().min(0).max(10).optional(),
  })
  .refine((play) => play.spread !== undefined || play.guard !== undefined, { error: "spread, guard, or both" });

/**
 * A hand-written strategy played instead of the network (#416, lib/armata/playbook/playbook.ts `PlanSchema`, which
 * the game worker checks): the agent's own play, to find what beats the built-in AI.
 */
export const PlaybookSettingsSchema = z.record(z.string(), z.unknown()).refine((plan) => JSON.stringify(plan).length <= 4000, {
  error: "A playbook of at most 4000 characters",
});

/**
 * A duel's other side (#416): a kept network (or a playbook played instead of it), not the built-in AI. The test's
 * commander plays `side` (blue unless red), the rival the other.
 */
export const RivalSchema = z.object({
  networkId: UuidSchema,
  playbook: PlaybookSettingsSchema.optional(),
});
export type Rival = z.output<typeof RivalSchema>;

/** A test of a network: it plays each map once against the built-in AI (or a rival: a duel), scored as the trainer's exam. */
export const ExamCommandSchema = z.object({
  type: z.literal("exam"),
  networkId: UuidSchema,
  tweak: OutputTweakSchema.optional(),
  hold: HoldRuleSchema.optional(),
  play: PlayOptionsSchema.optional(),
  playbook: PlaybookSettingsSchema.optional(),
  rival: RivalSchema.optional(),
  side: z.enum(["blue", "red"], { error: "blue or red" }).optional(),
  // up to 40: a test on 30+ maps none of the trainings saw (#416)
  maps: z.array(MapSeedSchema).min(1, { error: "At least one map" }).max(40),
  difficulty: AiDifficultySchema.optional(),
  decideEveryS: seconds("decideEveryS", 5, 120).optional(),
  maxS: seconds("maxS", 90, MAX_GAME_S).optional(),
});
export type ExamCommand = z.output<typeof ExamCommandSchema>;

/** One game of a network on a map, played (and shown on /lab/watch) beside whatever the tab does; told as numbers. */
export const WatchCommandSchema = z.object({
  type: z.literal("watch"),
  networkId: UuidSchema,
  tweak: OutputTweakSchema.optional(),
  hold: HoldRuleSchema.optional(),
  play: PlayOptionsSchema.optional(),
  playbook: PlaybookSettingsSchema.optional(),
  map: MapSeedSchema,
  difficulty: AiDifficultySchema.optional(),
  decideEveryS: seconds("decideEveryS", 5, 120).optional(),
  maxS: seconds("maxS", 90, MAX_GAME_S).optional(),
});
export type WatchCommand = z.output<typeof WatchCommandSchema>;

/** Commands the server answers itself, as the tab's person (they show in the tab's log). */
export const ServerCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("trainings") }),
  z.object({ type: z.literal("training"), id: UuidSchema }),
  z.object({ type: z.literal("networks") }),
  /** a training this browser plays (the tab takes the queued ones, one after another) */
  CreateTrainingInputSchema.omit({ runner: true }).extend({ type: z.literal("train") }),
  z.object({ type: z.literal("stop"), id: UuidSchema }),
  z.object({ type: z.literal("resume"), id: UuidSchema, generations: z.number().int().min(1).max(MAX_GENERATIONS).optional() }),
  z.object({ type: z.literal("keep"), id: UuidSchema, name: TnnNameSchema }),
  /** a kept network copied with some outputs' biases nudged (#416), kept under a new name */
  z.object({ type: z.literal("derive"), networkId: UuidSchema, name: TnnNameSchema, tweak: OutputTweakSchema }),
  /**
   * a new network that plays what its output biases say (#416): its other weights 0 but the first layer's, small and
   * random, so a training can move them; version 5's biases set the playbook's knobs (tnn/policy5.ts `SEED_V5`)
   */
  z.object({
    type: z.literal("seed"),
    name: TnnNameSchema,
    version: z.number().int().min(1).max(99),
    hidden: z.number().int().min(0).max(32),
    biases: OutputTweakSchema,
    seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
    /** the hidden layer's links to the outputs: random of this spread (absent: 0, the outputs are the biases) */
    links: z.number().min(0).max(2).optional(),
  }),
]);
export type ServerCommand = z.output<typeof ServerCommandSchema>;

/**
 * The /lite page's training (#469), in the tab: `state` (its settings, the last `history` generations), `train`
 * (`generations` more, 0 until paused; the end comes as a `lite` event), `pause`, `reset` (fresh networks), `set`
 * (`config` and `rewards` partly, as the page's settings; `cores`; `runFor`), `export` (the save Export writes) and
 * `import` (one put back, as Import does; #474), `best` (the best networks kept, back). Only while the tab shows /lite.
 */
export const LiteCommandSchema = z.discriminatedUnion("do", [
  z.object({ type: z.literal("lite"), do: z.literal("state"), history: z.number().int().min(0).max(1000).optional() }),
  z.object({ type: z.literal("lite"), do: z.literal("train"), generations: z.number().int().min(0).max(100_000).optional() }),
  z.object({ type: z.literal("lite"), do: z.literal("pause") }),
  z.object({ type: z.literal("lite"), do: z.literal("reset") }),
  z.object({ type: z.literal("lite"), do: z.literal("export") }),
  // checked in the tab (LiteSaveSchema), as a file Import reads
  z.object({ type: z.literal("lite"), do: z.literal("import"), save: z.record(z.string(), z.unknown()) }),
  // the best networks kept (an evaluation's best, in the tab's save), back in place of these
  z.object({ type: z.literal("lite"), do: z.literal("best") }),
  z.object({
    type: z.literal("lite"),
    do: z.literal("set"),
    config: z.record(z.string(), z.unknown()).optional(),
    rewards: z.record(z.string(), z.number()).optional(),
    cores: z.number().int().min(1).max(64).optional(),
    runFor: z.number().int().min(0).max(100_000).optional(),
  }),
  // #733: the battle on screen, for the agent to study (`map`: a new one on that map first)
  z.object({ type: z.literal("lite"), do: z.literal("watch"), map: z.number().int().min(0).max(1_000_000_000).optional(), every: z.number().min(1).max(600).optional() }),
  // #733: the networks saved on the server (to choose a side's), and who fights on each side of the battle on screen
  // (west: "training" or "save:<id>"; east: "training", "rules", "mirror" or "save:<id>", as the battle card's choices)
  z.object({ type: z.literal("lite"), do: z.literal("saves") }),
  z.object({ type: z.literal("lite"), do: z.literal("sides"), west: z.string().max(80).optional(), east: z.string().max(80).optional() }),
]);
export type LiteCommand = z.output<typeof LiteCommandSchema>;

/** Commands the tab answers (within 30 s; a test answers at once and its result comes as an event). */
export const PageCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("state") }),
  z.object({ type: z.literal("cores"), count: z.number().int().min(1).max(64) }),
  ExamCommandSchema,
  /** stop playing the training here (it waits for a browser; this tab would take it again: stop it instead) */
  z.object({ type: z.literal("leave") }),
  /** a line for the person, in the tab's log */
  z.object({ type: z.literal("say"), text: z.string().trim().min(1).max(500) }),
  /**
   * reload the page (a new build of the app or of armata.game's engine): a training under way is left first, once
   * its generation is saved (`now`: at once, the generation's games lost), and taken again after the reload
   */
  z.object({ type: z.literal("reload"), now: z.boolean().optional() }),
  WatchCommandSchema,
  LiteCommandSchema,
]);
export type PageCommand = z.output<typeof PageCommandSchema>;

export const SERVER_COMMANDS = ["trainings", "training", "networks", "train", "stop", "resume", "keep", "derive"] as const;
export const PAGE_COMMANDS = ["state", "cores", "exam", "leave", "say", "reload", "watch", "lite"] as const;

export const BridgeCommandSchema = z.union([ServerCommandSchema, PageCommandSchema], {
  error: `A command's type is one of: ${[...SERVER_COMMANDS, ...PAGE_COMMANDS].join(", ")}`,
});
export type BridgeCommand = z.output<typeof BridgeCommandSchema>;
export type BridgeCommandInput = z.input<typeof BridgeCommandSchema>;

export const isPageCommand = (command: BridgeCommand): command is PageCommand =>
  (PAGE_COMMANDS as readonly string[]).includes(command.type);

/** A command as the tab receives it: to answer, or (`notice`) a server command's line for its log. */
export const DeliveredCommandSchema = z.object({
  id: z.number().int(),
  command: BridgeCommandSchema,
  notice: z.string().nullable(),
  at: IsoDateTimeSchema,
});
export type DeliveredCommand = z.output<typeof DeliveredCommandSchema>;

export const CommandAnswerSchema = z.discriminatedUnion("ok", [
  z.object({ id: z.number().int(), ok: z.literal(true), data: z.unknown() }),
  z.object({ id: z.number().int(), ok: z.literal(false), error: z.string().max(1000) }),
]);
export type CommandAnswer = z.output<typeof CommandAnswerSchema>;

/**
 * What the tab tells the agent unasked: a test's result, a training started or ended, a line the person wrote, a
 * watched game told as numbers, the page about to reload, a /lite run ended (#469).
 */
export const BRIDGE_EVENT_KINDS = ["exam", "training", "message", "watch", "page", "lite"] as const;
export const PageEventSchema = z.object({
  kind: z.enum(BRIDGE_EVENT_KINDS),
  text: z.string().trim().min(1).max(1000),
  data: z.unknown().optional(),
});
export type PageEvent = z.output<typeof PageEventSchema>;

export const BridgeEventSchema = PageEventSchema.extend({ seq: z.number().int(), at: IsoDateTimeSchema });
export type BridgeEvent = z.output<typeof BridgeEventSchema>;

/** The bridge card's line to the agent. */
export const BridgeMessageFormSchema = z.object({ text: z.string().trim().min(1, { error: "Write something first" }).max(1000) });
export type BridgeMessageForm = z.input<typeof BridgeMessageFormSchema>;
