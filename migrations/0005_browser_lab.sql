CREATE TYPE "public"."training_runner" AS ENUM('server', 'browser');--> statement-breakpoint
ALTER TABLE "tnn_trainings" ADD COLUMN "runner" "training_runner" DEFAULT 'server' NOT NULL;--> statement-breakpoint
ALTER TABLE "tnn_trainings" ADD COLUMN "lease_id" uuid;--> statement-breakpoint
ALTER TABLE "tnn_trainings" ADD COLUMN "lease_until" timestamp with time zone;