ALTER TYPE "public"."commander_kind" ADD VALUE 'lite';--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "lite_network_id" uuid;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_lite_network_id_lite_networks_id_fk" FOREIGN KEY ("lite_network_id") REFERENCES "public"."lite_networks"("id") ON DELETE set null ON UPDATE no action;