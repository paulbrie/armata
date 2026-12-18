ALTER TABLE "agent_duels" ADD COLUMN "map_size" text;--> statement-breakpoint
ALTER TABLE "duel_series" ADD COLUMN "swap_sides" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "duel_series" ADD COLUMN "maps" text DEFAULT 'small' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_duels" ADD CONSTRAINT "agent_duels_map_size" CHECK ("agent_duels"."map_size" is null or "agent_duels"."map_size" in ('small', 'medium', 'large'));--> statement-breakpoint
ALTER TABLE "duel_series" ADD CONSTRAINT "duel_series_maps" CHECK ("duel_series"."maps" in ('small', 'medium', 'large', 'rotate'));