ALTER TABLE "agents" ADD COLUMN "doctrine" text;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_doctrine_length" CHECK (char_length("agents"."doctrine") between 1 and 20000);