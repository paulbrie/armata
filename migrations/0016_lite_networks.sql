CREATE TABLE "lite_networks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"generation" integer NOT NULL,
	"hidden" integer NOT NULL,
	"save" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lite_networks_name_length" CHECK (char_length("lite_networks"."name") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "lite_networks" ADD CONSTRAINT "lite_networks_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lite_networks_owner_idx" ON "lite_networks" USING btree ("owner_id","created_at");