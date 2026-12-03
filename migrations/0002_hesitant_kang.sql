CREATE TYPE "public"."agent_status" AS ENUM('offline', 'waiting', 'seated', 'playing', 'error');--> statement-breakpoint
CREATE TYPE "public"."battle_status" AS ENUM('running', 'finished', 'failed', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."commander_kind" AS ENUM('claude', 'scripted');--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"credential" text NOT NULL,
	"commander" "commander_kind" DEFAULT 'claude' NOT NULL,
	"model" text,
	"decision_interval_s" integer DEFAULT 15 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"status" "agent_status" DEFAULT 'offline' NOT NULL,
	"status_detail" text,
	"room" text,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_credential_hex" CHECK ("agents"."credential" ~ '^[0-9a-f]{32}$'),
	CONSTRAINT "agents_decision_interval" CHECK ("agents"."decision_interval_s" between 5 and 300)
);
--> statement-breakpoint
CREATE TABLE "battles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"room" text NOT NULL,
	"battle" text NOT NULL,
	"address" text NOT NULL,
	"player_id" text NOT NULL,
	"side" text NOT NULL,
	"faction" text,
	"api" integer NOT NULL,
	"context" jsonb NOT NULL,
	"status" "battle_status" DEFAULT 'running' NOT NULL,
	"result" text,
	"scores" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "decisions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "decisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"battle_id" uuid NOT NULL,
	"tick" integer NOT NULL,
	"battle_time_s" real NOT NULL,
	"phase" text NOT NULL,
	"commander" "commander_kind" NOT NULL,
	"model" text,
	"situation" jsonb NOT NULL,
	"snapshot" jsonb,
	"plan" text DEFAULT '' NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"orders" jsonb NOT NULL,
	"outcomes" jsonb NOT NULL,
	"error" text,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "battles" ADD CONSTRAINT "battles_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_battle_id_battles_id_fk" FOREIGN KEY ("battle_id") REFERENCES "public"."battles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agents_credential_unique" ON "agents" USING btree ("credential");--> statement-breakpoint
CREATE INDEX "agents_owner_idx" ON "agents" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "battles_agent_started_idx" ON "battles" USING btree ("agent_id","started_at");--> statement-breakpoint
CREATE INDEX "decisions_battle_idx" ON "decisions" USING btree ("battle_id","id");