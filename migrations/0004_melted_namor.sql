CREATE TYPE "public"."training_status" AS ENUM('queued', 'running', 'stopping', 'stopped', 'finished', 'failed');--> statement-breakpoint
ALTER TYPE "public"."commander_kind" ADD VALUE 'tnn';--> statement-breakpoint
CREATE TABLE "tnn_networks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"hidden" integer NOT NULL,
	"input_version" integer NOT NULL,
	"weights" jsonb NOT NULL,
	"training_id" uuid,
	"generation" integer,
	"exam" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tnn_networks_name_length" CHECK (char_length("tnn_networks"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "tnn_trainings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" "training_status" DEFAULT 'queued' NOT NULL,
	"config" jsonb NOT NULL,
	"from_network_id" uuid,
	"state" jsonb,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"progress" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tnn_trainings_name_length" CHECK (char_length("tnn_trainings"."name") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "network_id" uuid;--> statement-breakpoint
ALTER TABLE "tnn_networks" ADD CONSTRAINT "tnn_networks_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tnn_networks" ADD CONSTRAINT "tnn_networks_training_id_tnn_trainings_id_fk" FOREIGN KEY ("training_id") REFERENCES "public"."tnn_trainings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tnn_trainings" ADD CONSTRAINT "tnn_trainings_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tnn_trainings" ADD CONSTRAINT "tnn_trainings_from_network_id_tnn_networks_id_fk" FOREIGN KEY ("from_network_id") REFERENCES "public"."tnn_networks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tnn_networks_owner_idx" ON "tnn_networks" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "tnn_trainings_owner_idx" ON "tnn_trainings" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "tnn_trainings_status_idx" ON "tnn_trainings" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_network_id_tnn_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."tnn_networks"("id") ON DELETE set null ON UPDATE no action;