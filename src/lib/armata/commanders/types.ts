import type { CommanderDecision } from "@/schemas/armata/orders";
import type { Commander as CommanderKind } from "@/schemas/entities/agent";
import type { BattleContext, Situation } from "@/lib/armata/situation";

/** What a commander remembers between decisions: its plan, and how its last orders fared. */
export interface CommanderMemory {
  plan: string | null;
  recent: { timeS: number; orders: string[]; problems: string[] }[];
}

export interface DecisionInput {
  context: BattleContext;
  situation: Situation;
  memory: CommanderMemory;
}

/**
 * Decides a side's orders from its situation, a few times a minute. Claude CLI, the scripted baseline, and
 * (next) a tiny net all fit here: the agent runner neither knows nor cares which one plays.
 */
export interface Commander {
  readonly kind: CommanderKind;
  readonly model: string | null;
  decide(input: DecisionInput, signal?: AbortSignal): Promise<CommanderDecision>;
}

export const emptyMemory = (): CommanderMemory => ({ plan: null, recent: [] });
