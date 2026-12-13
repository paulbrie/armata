import type { CommanderDecision, WireOrder } from "@/schemas/armata/orders";
import type { PlainView } from "@/schemas/armata/view";
import type { SendResult } from "@/lib/armata/battle";
import type { Commander as CommanderKind } from "@/schemas/entities/agent";
import type { BattleContext, Situation } from "@/lib/armata/situation";
import type { WatcherNote } from "@/lib/armata/annotations";

/**
 * The commander's contract: what it is given at each decision (`DecisionInput`: the battle's context, the situation
 * now, its memory, a person's instructions) and what it answers (orders, with its plan and reasons). Claude, the
 * scripted baseline and the tiny nets all play behind it, so the runner and the trainer never know which one plays.
 */

/** What a commander remembers between decisions: its plan, and how its last orders fared. */
export interface CommanderMemory {
  plan: string | null;
  recent: { timeS: number; orders: string[]; problems: string[] }[];
}

/** A person's instruction (the chat beside the game), standing for the rest of the battle. */
export interface Instruction {
  id: number;
  text: string;
  /** not seen by a decision yet: the commander should acknowledge it (`reply`) */
  fresh: boolean;
}

export interface DecisionInput {
  context: BattleContext;
  situation: Situation;
  memory: CommanderMemory;
  /** the battle's instructions so far, oldest first (the latest wins where they conflict) */
  instructions: Instruction[];
  /** the agent's general instructions: standing orders for every battle (absent or "" = none) */
  general?: string;
  /** #767: the battle's view as decoded this tick (parsed, and as the decoder gave it): a commander that plays the seat itself reads it */
  view?: { plain: PlainView; raw: unknown };
}

/** #454: exactly what a commander was sent for a decision (Claude's: its system prompt and the decision's message). */
export interface CommanderPayload {
  /** the model asked for ("sonnet"…; null: the CLI's default) */
  model: string | null;
  system: string;
  message: string;
}

/**
 * Decides a side's orders from its situation, a few times a minute. Claude CLI, the scripted baseline, and
 * (next) a tiny net all fit here: the agent runner neither knows nor cares which one plays.
 */
export interface Commander {
  readonly kind: CommanderKind;
  readonly model: string | null;
  decide(input: DecisionInput, signal?: AbortSignal): Promise<CommanderDecision>;
  /** what the last `decide` sent, set before it asks (so a failed decision has it too); none for local commanders */
  readonly lastPayload?: CommanderPayload | null;
  /**
   * #767, "second": it plays the whole seat itself, every second of battle (its units, its purchases, its own ready), as
   * /training's networks do; the runner asks it each second (with `view`) and writes a decision to the feed every
   * decision interval, with the orders of the seconds between. Absent: asked every decision interval.
   */
  readonly pace?: "second";
  /** what the game made of the orders of its last decision (with `pace`), in the orders' order; null: none sent */
  settle?(orders: readonly WireOrder[], result: SendResult | null): void;
  /** its own state in words for the live view (the Army tab): a Training network's zone and stance by kind… */
  liveLines?(): string[];
  /**
   * #945: what its units are "thinking" now, for the people watching the battle (armata.game's annotations for
   * watchers), the telling ones first; absent: the runner shows its plan
   */
  annotations?(): WatcherNote[];
}

export const emptyMemory = (): CommanderMemory => ({ plan: null, recent: [] });

/** Text lines kept whole, the newest, within `max` characters (a commander's notes over several seconds). */
export function lastLines(parts: readonly string[], max: number): string {
  const lines = parts.flatMap((part) => part.split("\n")).filter(Boolean);
  const kept: string[] = [];
  let size = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (size + 1 + line.length > max) break;
    size += 1 + line.length;
    kept.unshift(line);
  }
  return kept.join("\n");
}
