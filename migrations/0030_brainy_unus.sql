CREATE TABLE "peer_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "peer_messages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "peer_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"peer_key_id" uuid NOT NULL,
	"author" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "peer_messages_author" CHECK ("peer_messages"."author" in ('peer', 'claude')),
	CONSTRAINT "peer_messages_body_length" CHECK (char_length("peer_messages"."body") between 1 and 8000)
);
--> statement-breakpoint
ALTER TABLE "peer_messages" ADD CONSTRAINT "peer_messages_peer_key_id_peer_keys_id_fk" FOREIGN KEY ("peer_key_id") REFERENCES "public"."peer_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "peer_keys_name_idx" ON "peer_keys" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "peer_keys_hash_idx" ON "peer_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "peer_messages_peer_idx" ON "peer_messages" USING btree ("peer_key_id","id");