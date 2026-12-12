CREATE TABLE "status_chat" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "status_chat_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"author" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "status_chat_author" CHECK ("status_chat"."author" in ('owner', 'claude')),
	CONSTRAINT "status_chat_body_length" CHECK (char_length("status_chat"."body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE "status_opinions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "status_opinions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"author" text NOT NULL,
	"about" text,
	"body" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"reply" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	CONSTRAINT "status_opinions_author_length" CHECK (char_length("status_opinions"."author") between 1 and 80),
	CONSTRAINT "status_opinions_about_length" CHECK ("status_opinions"."about" is null or char_length("status_opinions"."about") between 1 and 80),
	CONSTRAINT "status_opinions_body_length" CHECK (char_length("status_opinions"."body") between 10 and 4000),
	CONSTRAINT "status_opinions_reply_length" CHECK ("status_opinions"."reply" is null or char_length("status_opinions"."reply") between 1 and 2000),
	CONSTRAINT "status_opinions_status" CHECK ("status_opinions"."status" in ('new', 'read', 'trying', 'adopted', 'declined'))
);
--> statement-breakpoint
CREATE INDEX "status_opinions_created_idx" ON "status_opinions" USING btree ("created_at");