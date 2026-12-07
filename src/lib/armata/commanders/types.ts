import type { CommanderDecision } from "@/schemas/armata/orders";
import type { Commander as CommanderKind } from "@/schemas/entities/agent";
import type { BattleContext, Situation } from "@/lib/armata/situation";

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
}

export const emptyMemory = (): CommanderMemory => ({ plan: null, recent: [] });
