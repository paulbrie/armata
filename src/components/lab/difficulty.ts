import type { AiDifficulty } from "@/schemas/entities/tnn";

/** The built-in AI's levels as the Lab's pickers name them (#413). */
export const DIFFICULTY_TEXT: Record<AiDifficulty, string> = {
  easy: "Easy (a new room's: slow to fire, no extra income)",
  medium: "Medium (the game's default, +30% income)",
  hard: "Hard (+60% income)",
};
