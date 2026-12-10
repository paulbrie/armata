CREATE TABLE "agent_duels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"blue_agent_id" uuid NOT NULL,
	"red_agent_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"room" text,
	"battle" text,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "agent_duels_status" CHECK ("agent_duels"."status" in ('queued', 'hosting', 'playing', 'done', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "agent_duels" ADD CONSTRAINT "agent_duels_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_duels" ADD CONSTRAINT "agent_duels_blue_agent_id_agents_id_fk" FOREIGN KEY ("blue_agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_duels" ADD CONSTRAINT "agent_duels_red_agent_id_agents_id_fk" FOREIGN KEY ("red_agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_duels_status_idx" ON "agent_duels" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "agent_duels_owner_idx" ON "agent_duels" USING btree ("owner_id","created_at");