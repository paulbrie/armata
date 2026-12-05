CREATE TABLE "lab_bridges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"agent_name" text,
	"agent_token_hash" text,
	"claimed_at" timestamp with time zone,
	"last_agent_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lab_bridges_agent_name_length" CHECK ("lab_bridges"."agent_name" is null or char_length("lab_bridges"."agent_name") between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "lab_bridges" ADD CONSTRAINT "lab_bridges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lab_bridges_code_unique" ON "lab_bridges" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "lab_bridges_token_unique" ON "lab_bridges" USING btree ("agent_token_hash");--> statement-breakpoint
CREATE INDEX "lab_bridges_user_idx" ON "lab_bridges" USING btree ("user_id","created_at");