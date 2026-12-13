import { z } from "zod";
import { IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
import { COMMANDERS, AGENT_STATUSES, BATTLE_STATUSES, MESSAGE_AUTHORS } from "@/schemas/common/armata";

export { COMMANDERS, AGENT_STATUSES, BATTLE_STATUSES, MESSAGE_AUTHORS } from "@/schemas/common/armata";

/** An AI that plays Armata: its credential (secret, never sent back), who decides, and where it is now. */

export const CommanderSchema = z.enum(COMMANDERS);
export type Commander = z.output<typeof CommanderSchema>;

export const AgentStatusSchema = z.enum(AGENT_STATUSES);
export type AgentStatus = z.output<typeof AgentStatusSchema>;

export const BattleStatusSchema = z.enum(BATTLE_STATUSES);
export type BattleStatus = z.output<typeof BattleStatusSchema>;

/** The X-Player the game's Developer page makes for an AI: 32 lowercase hex digits. */
export const CredentialSchema = z
  .string({ error: "Paste the AI's credential" })
  .trim()
  .toLowerCase()
  .regex(/^[0-9a-f]{32}$/, { error: "A credential is 32 hexadecimal digits" });

/** The Claude models an agent's commander can be (the CLI's aliases: each the latest of its family), offered on /agents. */
export const CLAUDE_MODELS = [
  { value: "sonnet", label: "Sonnet" },
  { value: "opus", label: "Opus" },
  { value: "haiku", label: "Haiku" },
] as const;

/** A Claude CLI model: an alias (sonnet, haiku, opus) or a model id. */
export const ModelSchema = z
  .string()
  .trim()
  .max(60, { error: "Model name is too long" })
  .regex(/^[a-z0-9][a-z0-9.\-[\]]*$/i, { error: "Use a model alias (sonnet, haiku, opus) or a model id" });

export const AgentNameSchema = z
  .string({ error: "Name is required" })
  .trim()
  .min(1, { error: "Name is required" })
  .max(40, { error: "Name is too long (40 characters max)" });

export const DecisionIntervalSchema = z.coerce
  .number({ error: "Enter a number of seconds" })
  .int({ error: "Whole seconds" })
  .min(5, { error: "At least 5 seconds" })
  .max(300, { error: "At most 300 seconds" });

/**
 * Standing orders for every battle ("prefer helicopters to move troops quickly"): the commander reads them with each
 * decision. Up to 10,000 characters (#464: 1000 was too short for a person's whole playbook).
 */
export const GENERAL_INSTRUCTIONS_MAX_CHARS = 10_000;

export const GeneralInstructionsSchema = z
  .string()
  .trim()
  .max(GENERAL_INSTRUCTIONS_MAX_CHARS, { error: `Keep them under ${GENERAL_INSTRUCTIONS_MAX_CHARS.toLocaleString("en")} characters` });

/** #442: a Claude commander's doctrine (how it fights: the editable part of its prompt), when its owner writes their own. */
export const DOCTRINE_MAX_CHARS = 20_000;

export const DoctrineSchema = z
  .string()
  .trim()
  .max(DOCTRINE_MAX_CHARS, { error: `Keep it under ${DOCTRINE_MAX_CHARS.toLocaleString("en")} characters` });

export const PublicAgentSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  commander: CommanderSchema,
  model: z.string().nullable(),
  decisionIntervalS: z.number().int(),
  /** the trained network a "tnn" commander plays */
  networkId: UuidSchema.nullable(),
  /** #767: the save from /training a "lite" commander plays */
  liteNetworkId: UuidSchema.nullable().default(null),
  /** standing orders for every battle ("" = none) */
  generalInstructions: z.string(),
  /** #442: its own doctrine (GET /api/agents/:id/doctrine has the text), not the built-in one */
  customDoctrine: z.boolean().default(false),
  enabled: z.boolean(),
  status: AgentStatusSchema,
  statusDetail: z.string().nullable(),
  room: z.string().nullable(),
  /** the credential's last four digits, to tell AIs apart */
  credentialHint: z.string(),
  lastSeenAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type PublicAgent = z.output<typeof PublicAgentSchema>;

export const CreateAgentInputSchema = z.object({
  name: AgentNameSchema,
  credential: CredentialSchema,
  commander: CommanderSchema.default("claude"),
  model: z.union([ModelSchema, z.literal("")]).optional(),
  decisionIntervalS: DecisionIntervalSchema.default(15),
  networkId: UuidSchema.nullable().optional(),
  liteNetworkId: UuidSchema.nullable().optional(),
});
export type CreateAgentInput = z.input<typeof CreateAgentInputSchema>;

export const UpdateAgentInputSchema = z
  .object({
    name: AgentNameSchema,
    commander: CommanderSchema,
    model: z.union([ModelSchema, z.literal("")]).nullable(),
    decisionIntervalS: DecisionIntervalSchema,
    networkId: UuidSchema.nullable(),
    liteNetworkId: UuidSchema.nullable(),
    enabled: z.boolean(),
    /** changing only these doesn't restart a battle under way: the worker reads them every few seconds */
    generalInstructions: GeneralInstructionsSchema,
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, { error: "Nothing to change" });
export type UpdateAgentInput = z.input<typeof UpdateAgentInputSchema>;

/** One battle an agent played (or is playing). */
export const PublicBattleSchema = z.object({
  id: UuidSchema,
  agentId: UuidSchema,
  room: z.string(),
  battle: z.string(),
  playerId: z.string(),
  side: z.string(),
  faction: z.string().nullable(),
  status: BattleStatusSchema,
  result: z.string().nullable(),
  scores: z.object({ us: z.number(), them: z.number() }).nullable(),
  startedAt: IsoDateTimeSchema,
  endedAt: IsoDateTimeSchema.nullable(),
});
export type PublicBattle = z.output<typeof PublicBattleSchema>;

/** The few numbers the feed shows beside a decision (src/lib/armata/situation.ts `snapshotOf`). */
export const DecisionSnapshotSchema = z.object({
  phase: z.string(),
  timeS: z.number(),
  credits: z.number().nullable(),
  ownUnits: z.number(),
  pending: z.number(),
  enemies: z.number(),
  contacts: z.number(),
  objectives: z.object({ us: z.number(), them: z.number(), neutral: z.number() }),
  scores: z.object({ us: z.number(), them: z.number() }).nullable(),
});
export type DecisionSnapshot = z.output<typeof DecisionSnapshotSchema>;

/** How one order fared: its readable label, and the game's answer. */
export const OrderOutcomeSchema = z.object({
  kind: z.string(),
  label: z.string(),
  /** admitted (error null), refused whole (error set), not sent (the batch was refused: `batch`) */
  status: z.enum(["admitted", "refused", "unsent"]),
  error: z.string().nullable(),
  /** units of an admitted order that couldn't carry it out: "37: destroyed" */
  refusedUnits: z.array(z.string()),
});
export type OrderOutcome = z.output<typeof OrderOutcomeSchema>;

/** #454: exactly what a commander was sent for a decision (Claude's system prompt and the decision's message). */
export const CommanderPayloadSchema = z.object({
  model: z.string().nullable(),
  system: z.string(),
  message: z.string(),
});
export type CommanderPayload = z.output<typeof CommanderPayloadSchema>;

export const DecisionEntrySchema = z.object({
  id: z.number().int(),
  battleId: UuidSchema,
  tick: z.number().int(),
  commander: CommanderSchema,
  model: z.string().nullable(),
  plan: z.string(),
  rationale: z.string(),
  /** #454: why each choice, in full ("" when the commander gave none) */
  explanation: z.string().default(""),
  /** #454: whether what the commander was sent is kept (GET …/decisions/:decisionId/payload) */
  hasPayload: z.boolean().default(false),
  outcomes: z.array(OrderOutcomeSchema),
  /** the person's instructions the commander had (oldest first) */
  instructions: z.array(z.string()),
  /**
   * Always "" since #465: a list doesn't carry them (up to 10,000 characters in every decision); the battle review's
   * decision detail has the text it had. Kept for extensions already installed, which expect the field.
   */
  generalInstructions: z.string().default(""),
  snapshot: DecisionSnapshotSchema.nullable(),
  error: z.string().nullable(),
  durationMs: z.number().int(),
  createdAt: IsoDateTimeSchema,
});
export type DecisionEntry = z.output<typeof DecisionEntrySchema>;

// --- #448: an agent's own log, live on its page ---------------------------------------------------------

export const AGENT_LOG_LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
export const AgentLogLevelSchema = z.enum(AGENT_LOG_LEVELS);
export type AgentLogLevel = z.output<typeof AgentLogLevelSchema>;

/** One line of what the agent worker logged for an agent: seated, battle started, decided, a dropped stream… */
export const AgentLogLineSchema = z.object({
  id: z.number().int(),
  level: AgentLogLevelSchema,
  msg: z.string(),
  /** the line's own fields (room, tick, orders, err…) */
  data: z.record(z.string(), z.unknown()),
  createdAt: IsoDateTimeSchema,
});
export type AgentLogLine = z.output<typeof AgentLogLineSchema>;

// --- the chat: a person's instructions to an agent, and its answers ---------------------------------

export const MessageAuthorSchema = z.enum(MESSAGE_AUTHORS);
export type MessageAuthor = z.output<typeof MessageAuthorSchema>;

export const MESSAGE_MAX_CHARS = 500;

export const MessageBodySchema = z
  .string({ error: "Write an instruction" })
  .trim()
  .min(1, { error: "Write an instruction" })
  .max(MESSAGE_MAX_CHARS, { error: `Keep it under ${MESSAGE_MAX_CHARS} characters` });

export const SendAgentMessageInputSchema = z.object({ body: MessageBodySchema });
export type SendAgentMessageInput = z.input<typeof SendAgentMessageInputSchema>;

export const AgentMessageSchema = z.object({
  id: z.number().int(),
  agentId: UuidSchema,
  /** the battle it belongs to; null: a user line sent between battles, waiting for the next one */
  battleId: UuidSchema.nullable(),
  author: MessageAuthorSchema,
  body: z.string(),
  /** user line: the first decision that read it (null = not read yet); agent line: the decision it came with */
  decisionId: z.number().int().nullable(),
  createdAt: IsoDateTimeSchema,
});
export type AgentMessage = z.output<typeof AgentMessageSchema>;

/**
 * An agent's battle as it stands, every 2 s (`src/lib/armata/live.ts`, the runner; `battles.live`): its money and
 * what it did with it, each of its units, the enemy it has identified, the zones, its orders and the game's answers.
 * Shown live by the Commander extension's Army tab, to tune the agents.
 */
const PointSchema = z.array(z.number()).length(2);

export const LiveUnitSchema = z.object({
  id: z.number().int(),
  kind: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  at: PointSchema,
  /** 0–100: a vehicle's hull, a squad's average soldier */
  health: z.number(),
  /** living soldiers, "6/8" (squads) */
  soldiers: z.string().optional(),
  /** rounds left, % of the most it has carried; absent: its weapons never run out */
  ammo: z.number().optional(),
  state: z.string(),
  /** its current order ("move → [980, 760]") */
  order: z.string().optional(),
  /** what its weapons aim at now ("T-90M 41", "a contact", "the ground") */
  aiming: z.array(z.string()).optional(),
  inside: z.string().optional(),
  suppression: z.string().optional(),
  smoke: z.number().optional(),
  holdingFire: z.boolean().optional(),
  withdrawing: z.boolean().optional(),
  /** the objective it stands in (id), if any */
  zone: z.string().optional(),
  cost: z.number().nullable(),
  /** seconds of battle since it took the field */
  sinceS: z.number(),
});
export type LiveUnit = z.output<typeof LiveUnitSchema>;

export const LiveEnemySchema = z.object({
  id: z.number().int(),
  kind: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  cost: z.number().nullable(),
  at: PointSchema,
  /** metres to the nearest unit of ours */
  nearestM: z.number().nullable(),
  damaged: z.boolean().optional(),
  inBuilding: z.boolean().optional(),
});
export type LiveEnemy = z.output<typeof LiveEnemySchema>;

export const LiveStateSchema = z.object({
  tick: z.number().int(),
  timeS: z.number(),
  phase: z.string(),
  /** seconds of fighting (after the preparation) */
  fightingS: z.number(),
  preparationRemainingS: z.number().nullable(),
  scores: z.object({ us: z.number(), them: z.number() }).nullable(),
  result: z.string().nullable(),
  money: z.object({
    credits: z.number(),
    incomePerMinute: z.number().nullable(),
    /** units on the field (the game's count) and the cap */
    units: z.number().nullable(),
    cap: z.number().nullable(),
    /** purchases on their way */
    pending: z.array(z.object({ kind: z.string(), name: z.string() })),
    /** credits at the first look, spent on purchases the game admitted, and received since (income, bounties, refunds) */
    start: z.number(),
    spent: z.number(),
    received: z.number(),
  }).nullable(),
  /** what it bought this battle, by kind (admitted purchases) */
  bought: z.array(z.object({ kind: z.string(), name: z.string(), count: z.number().int(), credits: z.number() })),
  /** its army's worth on the field (credits), and the enemy's it has identified now */
  worth: z.object({ ours: z.number(), theirs: z.number() }),
  objectives: z.array(
    z.object({
      id: z.string(),
      owner: z.string().nullable(),
      capturing: z.string().nullable(),
      progress: z.number(),
      contested: z.boolean(),
      /** our units and the enemies identified within 200 m of it */
      ours: z.number().int(),
      theirs: z.number().int(),
      /** its centre and radius (m); absent from states written before the extension's Battle tab */
      at: PointSchema.optional(),
      radius: z.number().optional(),
    }),
  ),
  /** the map's size (m) and where each side's purchases come in (our entry; the enemy's, if known); absent before the Battle tab */
  map: z.object({ size: PointSchema, home: PointSchema, enemyHome: PointSchema.nullable() }).optional(),
  units: z.array(LiveUnitSchema),
  /** our units gone this battle: destroyed (lost), or left the field (refunded, a jet out of fuel); `atS`: seconds of fighting */
  gone: z.array(z.object({ id: z.number().int(), name: z.string(), cost: z.number().nullable(), atS: z.number(), how: z.enum(["lost", "left"]) })),
  enemies: z.array(LiveEnemySchema),
  contacts: z.number().int(),
  /** enemy units identified at least once this battle */
  enemiesSeen: z.number().int(),
  orders: z.object({
    sent: z.number().int(),
    admitted: z.number().int(),
    refused: z.number().int(),
    unsent: z.number().int(),
    /** units of admitted orders that couldn't carry them out */
    unitsRefused: z.number().int(),
    /** why, most frequent first */
    reasons: z.array(z.object({ reason: z.string(), count: z.number().int() })),
    /** by kind of order (move, attack, confirm_purchase…) */
    byKind: z.array(z.object({ kind: z.string(), count: z.number().int() })),
  }),
  decisions: z.object({
    count: z.number().int(),
    failed: z.number().int(),
    /** how long the last one took and the mean (ms) */
    lastMs: z.number().nullable(),
    meanMs: z.number().nullable(),
    /** seconds of battle since the last one */
    sinceS: z.number().nullable(),
  }),
  /** the commander's own state in words (a Training network: each kind's zone and stance…) */
  commander: z.array(z.string()),
});
export type LiveState = z.output<typeof LiveStateSchema>;
