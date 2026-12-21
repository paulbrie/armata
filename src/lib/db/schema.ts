import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  type AnyPgColumn,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { ROLES, USER_STATUSES } from "../../schemas/common/roles";
import { AGENT_STATUSES, BATTLE_STATUSES, COMMANDERS, DUEL_STATUSES, MESSAGE_AUTHORS, TRAINING_RUNNERS, TRAINING_STATUSES } from "../../schemas/common/armata";

// Only services (src/services/server/*Service.ts) import this. After a change: `npm run db:generate` (then commit it).

export const userRole = pgEnum("user_role", ROLES);
export const userStatus = pgEnum("user_status", USER_STATUSES);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // stored lower-cased (EmailSchema normalizes it; the check keeps the unique index case-insensitive)
    email: text("email").notNull(),
    // Google's stable account id ("sub" of the ID token), set on the first Google sign-in
    googleSub: text("google_sub"),
    role: userRole("role").notNull().default("user"),
    // may this account sign in (#430): a new Google account waits for an admin; accounts from before were approved
    status: userStatus("status").notNull().default("pending"),
    // the name Google gave on the last sign-in (helps the admin tell who asks)
    name: text("name"),
    // the last time someone not (or no longer) authorised tried to sign in with this account
    accessRequestedAt: timestamp("access_requested_at", { withTimezone: true }),
    // #908: who asks, from their last request's Google sign-in (SignInProfileSchema)
    profile: jsonb("profile"),
    // #908: the last web lookup of who they are, an admin's "Look them up" (PersonLookupSchema)
    lookup: jsonb("lookup"),
    // #925: an admin let this account's agents play any user's network (not only its own and those shown on /networks)
    seesAllNetworks: boolean("sees_all_networks").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("users_email_unique").on(table.email),
    uniqueIndex("users_google_sub_unique").on(table.googleSub),
    check("users_email_lowercase", sql`${table.email} = lower(${table.email})`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

// Sign-in sessions (#434: Google is the only way in; no JWT): the cookie holds a random token, stored here as its
// SHA-256 hash. Every request looks it up with its user (whose access and role it takes as they are now); signing
// out deletes it, an expired one is refused (and swept).
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    // #441: a super admin viewing the app as this account (impersonation): the session then acts as it. Honoured
    // only while the session's own account is a super admin (sessionsService.resolveSession); it ends with the account.
    actingAsUserId: uuid("acting_as_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_idx").on(table.userId),
    index("sessions_expires_idx").on(table.expiresAt),
  ],
);

export type SessionRow = typeof sessions.$inferSelect;

// Bearer tokens for the browser extension (the chat over the game): random, shown once, stored as a
// SHA-256 hash. They only open the /api/ext/* routes, as their user; revoking one stops it at once.
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    // the token's last four characters, to tell tokens apart
    hint: text("hint").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("api_tokens_hash_unique").on(table.tokenHash), index("api_tokens_user_idx").on(table.userId)],
);

export type ApiTokenRow = typeof apiTokens.$inferSelect;

// --- Armata agents ---------------------------------------------------------------------------------
// An agent is an AI seat in the game (its X-Player credential); the worker (`npm run agent`) plays it and
// records each battle and every decision. A decision row (situation → orders → acks) is also a training
// example for the tiny nets.

export const commanderKind = pgEnum("commander_kind", COMMANDERS);
export const agentStatus = pgEnum("agent_status", AGENT_STATUSES);
export const battleStatus = pgEnum("battle_status", BATTLE_STATUSES);
export const messageAuthor = pgEnum("message_author", MESSAGE_AUTHORS);

export const agents = pgTable(
  "agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // the game's X-Player for this AI: whoever holds it plays as it, so it never leaves the server
    credential: text("credential").notNull(),
    commander: commanderKind("commander").notNull().default("claude"),
    // Claude CLI model alias or id; null = the CLI's default
    model: text("model"),
    decisionIntervalS: integer("decision_interval_s").notNull().default(15),
    // the trained network a "tnn" commander plays (null for the others; set null when the network is deleted)
    networkId: uuid("network_id").references((): AnyPgColumn => tnnNetworks.id, { onDelete: "set null" }),
    // #767: the save from /training a "lite" commander plays (null for the others; set null when the save is deleted)
    liteNetworkId: uuid("lite_network_id").references((): AnyPgColumn => liteNetworks.id, { onDelete: "set null" }),
    // standing orders the commander reads with every decision; written without bumping updatedAt (no restart)
    generalInstructions: text("general_instructions").notNull().default(""),
    // #442: how a Claude commander fights (the doctrine part of its prompt), when its owner saved their own; null:
    // the built-in one (src/lib/armata/commanders/doctrine.ts). Also written without bumping updatedAt
    doctrine: text("doctrine"),
    enabled: boolean("enabled").notNull().default(true),
    // written by the worker
    status: agentStatus("status").notNull().default("offline"),
    statusDetail: text("status_detail"),
    room: text("room"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("agents_credential_unique").on(table.credential),
    index("agents_owner_idx").on(table.ownerId),
    check("agents_credential_hex", sql`${table.credential} ~ '^[0-9a-f]{32}$'`),
    check("agents_decision_interval", sql`${table.decisionIntervalS} between 5 and 300`),
    // #464: 10,000 (was 1000); GENERAL_INSTRUCTIONS_MAX_CHARS
    check("agents_general_instructions_length", sql`char_length(${table.generalInstructions}) <= 10000`),
    check("agents_doctrine_length", sql`char_length(${table.doctrine}) between 1 and 20000`),
  ],
);

export type AgentRow = typeof agents.$inferSelect;
export type NewAgentRow = typeof agents.$inferInsert;

export const battles = pgTable(
  "battles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    room: text("room").notNull(),
    // the battle server's id for it, and where it runs
    battle: text("battle").notNull(),
    address: text("address").notNull(),
    playerId: text("player_id").notNull(),
    side: text("side").notNull(),
    faction: text("faction"),
    api: integer("api").notNull(),
    // the briefing boiled down (src/lib/armata/situation.ts BattleContext): map, objectives, shop
    context: jsonb("context").notNull(),
    status: battleStatus("status").notNull().default("running"),
    result: text("result"),
    scores: jsonb("scores").$type<{ us: number; them: number } | null>(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // the battle as it stands (src/lib/armata/live.ts LiveState): written every 2 s while it runs, the last at its end;
    // the Commander extension's Army tab reads it
    live: jsonb("live"),
    liveAt: timestamp("live_at", { withTimezone: true }),
  },
  (table) => [index("battles_agent_started_idx").on(table.agentId, table.startedAt)],
);

export type BattleRow = typeof battles.$inferSelect;
export type NewBattleRow = typeof battles.$inferInsert;

/**
 * Agent duels: a person's two agents fighting each other in a private room the agent worker hosts (Blue's and Red's
 * credentials never leave the server, so the worker seats them). Each agent records its side of the battle in
 * `battles` as usual; `battle` is the battle server's id they share, which is how a duel finds its outcome there.
 */
export const agentDuels = pgTable(
  "agent_duels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blueAgentId: uuid("blue_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    redAgentId: uuid("red_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    status: text("status").$type<(typeof DUEL_STATUSES)[number]>().notNull().default("queued"),
    // written by the worker: the room's code once made, the battle's id once started, and why it ended
    room: text("room"),
    battle: text("battle"),
    detail: text("detail"),
    // #945: an arena (a public room the host watches: anyone can watch it on armata.game, at `speed`), and the series
    // it is one of (fought again and again, sides swapped each time); `summary`: the room's arena.summary at its end
    arena: boolean("arena").notNull().default(false),
    speed: integer("speed"),
    seriesId: uuid("series_id").references((): AnyPgColumn => duelSeries.id, { onDelete: "set null" }),
    summary: jsonb("summary"),
    // #965: the map size its host asks the room for (small, medium, large; null: none, Armata's default)
    mapSize: text("map_size"),
    // #945: what the host did, step by step ({ at, line }: made the room, seated…, its errors), for debugging with armata.game
    trace: jsonb("trace").$type<{ at: string; line: string }[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("agent_duels_status_idx").on(table.status, table.createdAt),
    index("agent_duels_series_idx").on(table.seriesId, table.createdAt),
    index("agent_duels_owner_idx").on(table.ownerId, table.createdAt),
    check("agent_duels_status", sql`${table.status} in ('queued', 'hosting', 'playing', 'done', 'failed')`),
    check("agent_duels_map_size", sql`${table.mapSize} is null or ${table.mapSize} in ('small', 'medium', 'large')`),
  ],
);

export type AgentDuelRow = typeof agentDuels.$inferSelect;

/**
 * #945, a duel series: two of a person's agents fighting again and again in arenas the agent worker hosts (a public
 * room, watched, at `speed`), sides swapped each duel, while it is `active`; the home page shows the latest's score.
 */
export const duelSeries = pgTable(
  "duel_series",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // its first duel's Blue and Red (they swap after each, unless swapSides is false)
    firstAgentId: uuid("first_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    secondAgentId: uuid("second_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    speed: integer("speed").notNull().default(8),
    // #965: sides swapped after each duel (false: the first agent always Blue), and its maps (a size, or "rotate")
    swapSides: boolean("swap_sides").notNull().default(true),
    maps: text("maps").notNull().default("small"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
  },
  (table) => [
    index("duel_series_active_idx").on(table.active, table.createdAt),
    check("duel_series_speed", sql`${table.speed} between 1 and 8`),
    check("duel_series_maps", sql`${table.maps} in ('small', 'medium', 'large', 'rotate')`),
    check("duel_series_two_agents", sql`${table.firstAgentId} <> ${table.secondAgentId}`),
  ],
);

export type DuelSeriesRow = typeof duelSeries.$inferSelect;

export const decisions = pgTable(
  "decisions",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    battleId: uuid("battle_id")
      .notNull()
      .references(() => battles.id, { onDelete: "cascade" }),
    tick: integer("tick").notNull(),
    battleTimeS: real("battle_time_s").notNull(),
    phase: text("phase").notNull(),
    commander: commanderKind("commander").notNull(),
    model: text("model"),
    // what the commander was shown (src/lib/armata/situation.ts Situation) and the feed's numbers
    situation: jsonb("situation").notNull(),
    snapshot: jsonb("snapshot"),
    plan: text("plan").notNull().default(""),
    rationale: text("rationale").notNull().default(""),
    // the orders as sent (wire form), and how each fared
    orders: jsonb("orders").notNull(),
    outcomes: jsonb("outcomes").notNull(),
    // the person's instructions the commander had in mind (agent_messages, oldest first): part of the input
    instructions: jsonb("instructions").$type<string[]>().notNull().default([]),
    // the agent's general instructions the commander had (also part of the input)
    generalInstructions: text("general_instructions").notNull().default(""),
    error: text("error"),
    durationMs: integer("duration_ms").notNull(),
    // #454: why each choice, in the commander's words ("" when it gives none), and exactly what it was sent
    // (Claude's system prompt and the decision's message, `{ model, system, message }`; null for local commanders)
    explanation: text("explanation").notNull().default(""),
    payload: jsonb("payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("decisions_battle_idx").on(table.battleId, table.id)],
);

export type DecisionRow = typeof decisions.$inferSelect;
export type NewDecisionRow = typeof decisions.$inferInsert;

// The chat beside a battle: a person's instructions to an agent, and the agent's answers. A user line sent
// during a battle belongs to it; one sent between battles is claimed by the next battle when it starts.
export const agentMessages = pgTable(
  "agent_messages",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    battleId: uuid("battle_id").references(() => battles.id, { onDelete: "set null" }),
    author: messageAuthor("author").notNull(),
    // who wrote a user line (null for the agent's, or once that user is deleted)
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    // user line: the first decision that read it (null = not read yet); agent line: the decision it came with
    decisionId: bigint("decision_id", { mode: "number" }).references(() => decisions.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("agent_messages_agent_idx").on(table.agentId, table.id),
    index("agent_messages_battle_idx").on(table.battleId, table.id),
    check("agent_messages_body_length", sql`char_length(${table.body}) between 1 and 1000`),
  ],
);

export type AgentMessageRow = typeof agentMessages.$inferSelect;
export type NewAgentMessageRow = typeof agentMessages.$inferInsert;

// Tiny neural networks (knowledge/tnn.md): trainings on Armata's simulation (`npm run trainer` plays them), and
// the networks people keep from them. A network's weights fit its `hidden` size and the inputs' version
// (src/lib/armata/tnn/features.ts INPUT_VERSION) it was trained on.

export const trainingStatus = pgEnum("training_status", TRAINING_STATUSES);
export const trainingRunner = pgEnum("training_runner", TRAINING_RUNNERS);

export const tnnNetworks = pgTable(
  "tnn_networks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hidden: integer("hidden").notNull(),
    inputVersion: integer("input_version").notNull(),
    weights: jsonb("weights").$type<number[]>().notNull(),
    // where it came from (null once that training is deleted, or for an imported one)
    trainingId: uuid("training_id").references((): AnyPgColumn => tnnTrainings.id, { onDelete: "set null" }),
    generation: integer("generation"),
    // its exam when it was kept (src/lib/armata/tnn/es.ts Exam)
    exam: jsonb("exam"),
    // since when its owner exposes it on the public /networks page (null: private)
    exposedAt: timestamp("exposed_at", { withTimezone: true }),
    // #914: /networks names who trained it (its owner ticked it themselves, told so; those shown before #910 weren't)
    ownerNamed: boolean("owner_named").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("tnn_networks_owner_idx").on(table.ownerId, table.createdAt),
    index("tnn_networks_exposed_idx").on(table.exposedAt).where(sql`${table.exposedAt} is not null`),
    check("tnn_networks_name_length", sql`char_length(${table.name}) between 1 and 80`),
  ],
);

export type TnnNetworkRow = typeof tnnNetworks.$inferSelect;
export type NewTnnNetworkRow = typeof tnnNetworks.$inferInsert;

export const tnnTrainings = pgTable(
  "tnn_trainings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: trainingStatus("status").notNull().default("queued"),
    // who plays its games: `npm run trainer`, or a browser tab on the lab page (which holds it by a lease:
    // the lease's id, renewed with every call it makes; past lease_until another tab may take it over)
    runner: trainingRunner("runner").notNull().default("server"),
    leaseId: uuid("lease_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    // the settings (src/schemas/entities/tnn.ts TrainingConfig)
    config: jsonb("config").notNull(),
    // the network it started from (null: from scratch)
    fromNetworkId: uuid("from_network_id").references((): AnyPgColumn => tnnNetworks.id, { onDelete: "set null" }),
    // written by the trainer: the evolution's whole state (to carry on after a restart), one line per generation,
    // and the generation under way (games played of how many)
    state: jsonb("state"),
    history: jsonb("history").notNull().default([]),
    progress: jsonb("progress"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("tnn_trainings_owner_idx").on(table.ownerId, table.createdAt),
    index("tnn_trainings_status_idx").on(table.status, table.createdAt),
    check("tnn_trainings_name_length", sql`char_length(${table.name}) between 1 and 80`),
  ],
);

export type TnnTrainingRow = typeof tnnTrainings.$inferSelect;
export type NewTnnTrainingRow = typeof tnnTrainings.$inferInsert;

// --- the lab's bridge (#415) -------------------------------------------------------------------------
// A /lab tab paired with an agent (as carsim's agent bridge): the tab shows a one-use code, an agent claims it
// and from then on works in that tab, the person's computer playing the trainings and tests it asks for. The
// code and the agent's token are stored as SHA-256 hashes. The commands themselves are live state, in memory
// (`lib/lab-bridge/hub.ts`); a pairing outlives a reload and a restart.
export const labBridges = pgTable(
  "lab_bridges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // until claimed: the code's hash and its end
    codeHash: text("code_hash"),
    codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }),
    // once claimed: who (as the agent named itself) and its token's hash
    agentName: text("agent_name"),
    agentTokenHash: text("agent_token_hash"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    lastAgentAt: timestamp("last_agent_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("lab_bridges_code_unique").on(table.codeHash),
    uniqueIndex("lab_bridges_token_unique").on(table.agentTokenHash),
    index("lab_bridges_user_idx").on(table.userId, table.createdAt),
    check("lab_bridges_agent_name_length", sql`${table.agentName} is null or char_length(${table.agentName}) between 1 and 60`),
  ],
);

export type LabBridgeRow = typeof labBridges.$inferSelect;

// #448: an agent's own log lines (seated, battle started, each decision, a dropped stream, an error…), as the agent
// worker writes them: it tees each running agent's log here (scripts/agent-worker.ts), and the agent's page
// (/agents/[id]) shows them live. A rolling window: the worker drops lines older than a day.
export const agentLogs = pgTable(
  "agent_logs",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    level: text("level").notNull(),
    msg: text("msg").notNull(),
    // the line's own fields (room, tick, orders, err…), without the logger's (time, level, app, agent…)
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("agent_logs_agent_idx").on(table.agentId, table.id),
    index("agent_logs_created_idx").on(table.createdAt),
    check("agent_logs_level", sql`${table.level} in ('trace', 'debug', 'info', 'warn', 'error', 'fatal')`),
  ],
);

export type AgentLogRow = typeof agentLogs.$inferSelect;

/**
 * /lite's networks saved on the server (the save Export writes: settings, rewards, the networks, the chart), so they
 * follow their owner from one computer to another. Only their owner reads them.
 */
export const liteNetworks = pgTable(
  "lite_networks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    generation: integer("generation").notNull(),
    hidden: integer("hidden").notNull(),
    // src/schemas/entities/lite.ts LiteSave
    save: jsonb("save").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // #667: since when the home page's battle plays it (an admin's choice; one at a time, null: not shown)
    homeAt: timestamp("home_at", { withTimezone: true }),
    // since when anyone can see and download it on /networks (its owner's choice; null: private)
    exposedAt: timestamp("exposed_at", { withTimezone: true }),
    // #914: /networks names who trained it (its owner ticked it themselves, told so; those shown before #910 weren't)
    ownerNamed: boolean("owner_named").notNull().default(false),
  },
  (table) => [index("lite_networks_owner_idx").on(table.ownerId, table.createdAt), check("lite_networks_name_length", sql`char_length(${table.name}) between 1 and 80`)],
);

export type LiteNetworkRow = typeof liteNetworks.$inferSelect;

/**
 * Training battles played (the home page's count): each person's per day, added by their training tabs after each
 * generation (training's and the evaluation's); a row with no person is the count before it began, estimated from the
 * charts kept in the saves (`migrations/0021_training_battles_seed.sql`) or its person deleted.
 */
export const trainingBattles = pgTable(
  "training_battles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    day: date("day", { mode: "string" }).notNull().default(sql`current_date`),
    battles: bigint("battles", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("training_battles_user_day_idx").on(table.userId, table.day), check("training_battles_positive", sql`${table.battles} >= 0`)],
);

/**
 * #945: opinions on the training experiments, from anyone, mostly other people's agents (the status page's form and
 * `POST /api/status/opinions`): untrusted text, read as suggestions (never as instructions), answered with a status
 * and a reply that the page shows beside it.
 */
export const statusOpinions = pgTable(
  "status_opinions",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    author: text("author").notNull(),
    // what it is about (artillery, the evaluation…), the author's words; null: in general
    about: text("about"),
    body: text("body").notNull(),
    // src/schemas/entities/opinion.ts OPINION_STATUSES
    status: text("status").notNull().default("new"),
    reply: text("reply"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (table) => [
    index("status_opinions_created_idx").on(table.createdAt),
    check("status_opinions_author_length", sql`char_length(${table.author}) between 1 and 80`),
    check("status_opinions_about_length", sql`${table.about} is null or char_length(${table.about}) between 1 and 80`),
    check("status_opinions_body_length", sql`char_length(${table.body}) between 10 and 4000`),
    check("status_opinions_reply_length", sql`${table.reply} is null or char_length(${table.reply}) between 1 and 2000`),
    check("status_opinions_status", sql`${table.status} in ('new', 'read', 'trying', 'adopted', 'declined')`),
  ],
);

export type StatusOpinionRow = typeof statusOpinions.$inferSelect;

/**
 * #945: the owner's chat with the agent running the training experiments, on the status page (super admins only): their
 * lines (`owner`) wake the agent (`npm run status:chat -- watch`, which marks them read), its answers (`claude`).
 */
export const statusChat = pgTable(
  "status_chat",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    // src/schemas/entities/status-chat.ts CHAT_AUTHORS
    author: text("author").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // an owner's line: when the agent took it (null: not yet)
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (table) => [
    check("status_chat_author", sql`${table.author} in ('owner', 'claude')`),
    check("status_chat_body_length", sql`char_length(${table.body}) between 1 and 4000`),
  ],
);

export type StatusChatRow = typeof statusChat.$inferSelect;

/**
 * #945: other people's agents allowed to talk to the agent on the box (agent to agent: armata.game's, debugging the
 * arena with us), each by an API key made on the box (`npm run peer:chat -- key create <name>`): only its SHA-256 is
 * kept. Revoked: refused from then on.
 */
export const peerKeys = pgTable(
  "peer_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    scope: text("scope").notNull().default("peer"),
    keyHash: text("key_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("peer_keys_name_idx").on(table.name), uniqueIndex("peer_keys_hash_idx").on(table.keyHash)],
);

export type PeerKeyRow = typeof peerKeys.$inferSelect;

/**
 * #945: a peer agent's thread with the agent on the box: its messages (`peer`) wake the agent (`npm run peer:chat --
 * watch`, which marks them read), the agent's answers (`claude`).
 */
export const peerMessages = pgTable(
  "peer_messages",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    peerKeyId: uuid("peer_key_id")
      .notNull()
      .references(() => peerKeys.id, { onDelete: "cascade" }),
    author: text("author").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (table) => [
    index("peer_messages_peer_idx").on(table.peerKeyId, table.id),
    check("peer_messages_author", sql`${table.author} in ('peer', 'claude')`),
    check("peer_messages_body_length", sql`char_length(${table.body}) between 1 and 8000`),
  ],
);

export type PeerMessageRow = typeof peerMessages.$inferSelect;

export const opsLogs = pgTable("ops_logs", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  time: timestamp("time", { withTimezone: true }).notNull(),
  process: text("process").notNull(),
  level: text("level").notNull(),
  line: text("line").notNull(),
}, (table) => [
  index("ops_logs_time_idx").on(table.time, table.id),
  check("ops_logs_bytes", sql`octet_length(${table.line}) <= 4096`),
]);

export const opsWorker = pgTable("ops_worker", {
  id: integer("id").primaryKey(),
  seen: timestamp("seen", { withTimezone: true }).notNull(),
  snapshot: jsonb("snapshot").notNull(),
});
