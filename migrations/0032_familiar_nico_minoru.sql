CREATE TABLE "ops_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ops_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"time" timestamp with time zone NOT NULL,
	"process" text NOT NULL,
	"level" text NOT NULL,
	"line" text NOT NULL,
	CONSTRAINT "ops_logs_bytes" CHECK (octet_length("ops_logs"."line") <= 4096)
);
--> statement-breakpoint
CREATE TABLE "ops_worker" (
	"id" integer PRIMARY KEY NOT NULL,
	"seen" timestamp with time zone NOT NULL,
	"snapshot" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "peer_keys" ADD COLUMN "scope" text DEFAULT 'peer' NOT NULL;--> statement-breakpoint
CREATE INDEX "ops_logs_time_idx" ON "ops_logs" USING btree ("time","id");