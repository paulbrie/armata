CREATE TABLE "duel_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"first_agent_id" uuid NOT NULL,
	"second_agent_id" uuid NOT NULL,
	"speed" integer DEFAULT 8 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	CONSTRAINT "duel_series_speed" CHECK ("duel_series"."speed" between 1 and 8),
	CONSTRAINT "duel_series_two_agents" CHECK ("duel_series"."first_agent_id" <> "duel_series"."second_agent_id")
);
--> statement-breakpoint
ALTER TABLE "agent_duels" ADD COLUMN "arena" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_duels" ADD COLUMN "speed" integer;--> statement-breakpoint
ALTER TABLE "agent_duels" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_duels" ADD COLUMN "summary" jsonb;--> statement-breakpoint
ALTER TABLE "duel_series" ADD CONSTRAINT "duel_series_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_series" ADD CONSTRAINT "duel_series_first_agent_id_agents_id_fk" FOREIGN KEY ("first_agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_series" ADD CONSTRAINT "duel_series_second_agent_id_agents_id_fk" FOREIGN KEY ("second_agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "duel_series_active_idx" ON "duel_series" USING btree ("active","created_at");--> statement-breakpoint
ALTER TABLE "agent_duels" ADD CONSTRAINT "agent_duels_series_id_duel_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."duel_series"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_duels_series_idx" ON "agent_duels" USING btree ("series_id","created_at");