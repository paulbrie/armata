import { z } from "zod";
import { UuidSchema } from "@/schemas/common/primitives";

/** Armata's built-in AI's levels, weakest first (a pool's `ai:<level>` opponents). */
export const AI_LEVELS = ["easy", "medium", "hard"] as const;
export const AiLevelSchema = z.enum(AI_LEVELS);
export type AiLevel = z.output<typeof AiLevelSchema>;

/**
 * #868, the home page's scoreboard: the smallest commander that does best against Armata's own AI beside Claude, in
 * measured numbers only. The champion is the battlegroup shown on /networks with the best last evaluation against
 * Armata's AI (its highest level first, then the share of maps won; a tie goes to the smaller); null: none evaluated.
 */
export const ScoreboardChampionSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  /** who trained it, where its owner agreed to be named (#914); null: not named */
  trainedBy: z.string().nullable(),
  /** its networks (a commander's and one per kind of unit), their weights all together, each one's hidden neurons */
  networks: z.number().int().min(0),
  weights: z.number().int().min(0),
  hidden: z.number().int().min(0),
  generation: z.number().int().min(0),
  /** its last evaluation against Armata's AI, at that level: maps won of maps played (maps it never trained on) */
  level: AiLevelSchema,
  wins: z.number().int().min(0),
  maps: z.number().int().min(1),
  /** the generation evaluated */
  judged: z.number().int().min(0).nullable(),
});
export type ScoreboardChampion = z.output<typeof ScoreboardChampionSchema>;

/**
 * Claude's record against Armata's built-in AI: its finished battles where every enemy seat was the built-in AI (the
 * level isn't recorded), as totals only (no decisions, no one's name), and how long its decisions take (orders sent
 * included), over every decision it made without failing.
 */
export const ScoreboardClaudeSchema = z.object({
  games: z.number().int().min(0),
  won: z.number().int().min(0),
  lost: z.number().int().min(0),
  drawn: z.number().int().min(0),
  decisions: z.number().int().min(0),
  /** the median decision, in milliseconds (null: none yet) */
  medianMs: z.number().min(0).nullable(),
});
export type ScoreboardClaude = z.output<typeof ScoreboardClaudeSchema>;

export const ScoreboardResponseSchema = z.object({ champion: ScoreboardChampionSchema.nullable(), claude: ScoreboardClaudeSchema });
export type ScoreboardResponse = z.output<typeof ScoreboardResponseSchema>;
