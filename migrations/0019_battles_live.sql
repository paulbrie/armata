ALTER TABLE "battles" ADD COLUMN "live" jsonb;--> statement-breakpoint
ALTER TABLE "battles" ADD COLUMN "live_at" timestamp with time zone;