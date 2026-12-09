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
