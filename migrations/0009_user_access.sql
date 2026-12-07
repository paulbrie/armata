CREATE TYPE "public"."user_status" AS ENUM('pending', 'approved', 'denied');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "status" "user_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "access_requested_at" timestamp with time zone;--> statement-breakpoint
-- #430: every account from before access control was in use, so it stays authorised (new ones wait: DEFAULT pending)
UPDATE "users" SET "status" = 'approved';