import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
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
import { ROLES } from "../../schemas/common/roles";
import { AGENT_STATUSES, BATTLE_STATUSES, COMMANDERS } from "../../schemas/common/armata";

// Only services (src/services/server/*Service.ts) import this. After a change: `npm run db:generate`.

export const userRole = pgEnum("user_role", ROLES);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // stored lower-cased (EmailSchema normalizes it; the check keeps the unique index case-insensitive)
    email: text("email").notNull(),
    // null for accounts that only sign in with Google (password login then always fails)
    passwordHash: text("password_hash"),
    // Google's stable account id ("sub" of the ID token), set on the first Google sign-in
    googleSub: text("google_sub"),
    role: userRole("role").notNull().default("user"),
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

// --- Armata agents ---------------------------------------------------------------------------------
// An agent is an AI seat in the game (its X-Player credential); the worker (`npm run agent`) plays it and
// records each battle and every decision. A decision row (situation → orders → acks) is also a training
// example for the tiny nets.

export const commanderKind = pgEnum("commander_kind", COMMANDERS);
export const agentStatus = pgEnum("agent_status", AGENT_STATUSES);
export const battleStatus = pgEnum("battle_status", BATTLE_STATUSES);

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
  },
  (table) => [index("battles_agent_started_idx").on(table.agentId, table.startedAt)],
);

export type BattleRow = typeof battles.$inferSelect;
export type NewBattleRow = typeof battles.$inferInsert;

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
    error: text("error"),
    durationMs: integer("duration_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("decisions_battle_idx").on(table.battleId, table.id)],
);

export type DecisionRow = typeof decisions.$inferSelect;
export type NewDecisionRow = typeof decisions.$inferInsert;
