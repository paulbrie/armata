ALTER TABLE "agents" ADD COLUMN "general_instructions" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "general_instructions" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_general_instructions_length" CHECK (char_length("agents"."general_instructions") <= 1000);