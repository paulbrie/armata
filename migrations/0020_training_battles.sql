CREATE TABLE "training_battles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"day" date DEFAULT current_date NOT NULL,
	"battles" bigint NOT NULL,
	CONSTRAINT "training_battles_positive" CHECK ("training_battles"."battles" >= 0)
);
--> statement-breakpoint
ALTER TABLE "training_battles" ADD CONSTRAINT "training_battles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "training_battles_user_day_idx" ON "training_battles" USING btree ("user_id","day");