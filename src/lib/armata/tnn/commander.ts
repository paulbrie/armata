import type { CommanderDecision } from "@/schemas/armata/orders";
import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import { features, INPUT_VERSION, INPUTS, NETWORK_VERSIONS } from "@/lib/armata/tnn/features";
import { forward, weightCount, type NetShape } from "@/lib/armata/tnn/net";
import { act, emptyPolicyMemory, OUTPUTS, type PolicyMemory } from "@/lib/armata/tnn/policy";

/** A trained network as the commander plays it: its weights and the shape they fit. */
export interface TnnNetwork {
  name: string;
  hidden: number;
  weights: number[];
  /** the version it was trained on (features.ts): its inputs, and how its outputs are read */
  inputVersion: number;
}

export const shapeOf = (hidden: number): NetShape => ({ inputs: INPUTS.length, hidden, outputs: OUTPUTS.length });

export class NetworkMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NetworkMismatchError";
  }
}

export function checkNetwork(network: Pick<TnnNetwork, "hidden" | "weights" | "inputVersion">): NetShape {
  if (!NETWORK_VERSIONS.includes(network.inputVersion)) {
    throw new NetworkMismatchError(
      `the network is of version ${network.inputVersion}; this code plays versions ${NETWORK_VERSIONS.join(", ")} (new ones: ${INPUT_VERSION})`,
    );
  }
  const shape = shapeOf(network.hidden);
  if (network.weights.length !== weightCount(shape)) {
    throw new NetworkMismatchError(`the network has ${network.weights.length} weights; ${weightCount(shape)} fit its shape`);
  }
  return shape;
}

const fixed = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

/**
 * A tiny net as a commander: no model call, a few microseconds a decision. Its rationale is what it saw and
 * what it chose (the outputs that mattered), so the feed beside the game shows the net at work.
 */
export class TnnCommander implements Commander {
  readonly kind = "tnn" as const;
  readonly model: string;
  private readonly shape: NetShape;
  private readonly memory: PolicyMemory = emptyPolicyMemory();

  constructor(private readonly network: TnnNetwork) {
    this.shape = checkNetwork(network);
    this.model = network.name;
  }

  async decide({ context, situation, instructions }: DecisionInput): Promise<CommanderDecision> {
    const x = features(context, situation);
    const out = forward(this.shape, this.network.weights, x);
    const { orders, shares, notes } = act(context, situation, out, this.memory, this.network.inputVersion);
    const outputs = OUTPUTS.map((info, index) => `${info.name} ${fixed(out[index]!)}`).join(", ");
    const goes = shares.map((share, slot) => `obj ${slot + 1} ${Math.round(share * 100)}%`).join(" · ");
    return {
      plan: `Tiny net “${this.network.name}” (${this.shape.inputs} inputs, ${this.shape.hidden || "no"} hidden, ${this.shape.outputs} outputs): the army split ${goes || "nowhere yet"}.`,
      rationale: `${notes.length ? `${notes.join("; ")}.` : "Nothing to change."} Outputs: ${outputs}.`,
      orders,
      // a net can't read: say so, rather than leave the person waiting for an answer
      reply: instructions.some((instruction) => instruction.fresh) ? TNN_REPLY : "",
    };
  }
}

/** For a person's message in the chat: a net can't read. */
export const TNN_REPLY = "I'm a tiny neural network: I can't read instructions. Switch this AI to Claude on the Agents page to command it.";
