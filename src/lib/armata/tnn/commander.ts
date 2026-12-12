import type { CommanderDecision } from "@/schemas/armata/orders";
import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import { features, INPUT_VERSION, inputsOf, NETWORK_VERSIONS, sameFamily } from "@/lib/armata/tnn/features";
import { forward, outputBiasIndex, weightCount, type NetShape } from "@/lib/armata/tnn/net";
import { act, emptyPolicyMemory, outputsFor, outputsOf, type PlayOptions, type PolicyMemory } from "@/lib/armata/tnn/policy";
import { planFromOutputs } from "@/lib/armata/tnn/policy5";
import { PlaybookCommander } from "@/lib/armata/playbook/playbook";
import type { EsState } from "@/lib/armata/tnn/es";

/**
 * A tiny net as a commander: its weights checked against the shape of their version (net.ts, features.ts), then at
 * each decision the situation's numbers (features.ts) through the network (net.ts) into outputs, and the outputs into
 * orders (policy.ts; from version 5, the playbook's knobs: policy5.ts). Also how an older version's weights are
 * widened to train on as the current one.
 */

/** A trained network as the commander plays it: its weights and the shape they fit. */
export interface TnnNetwork {
  name: string;
  hidden: number;
  weights: number[];
  /** the version it was trained on (features.ts): its inputs, and how its outputs are read */
  inputVersion: number;
}

/** A network's shape: its hidden layer, and the outputs of its version (the current one: what trainings make). */
export const shapeOf = (hidden: number, version: number = INPUT_VERSION): NetShape => ({
  inputs: inputsOf(version).length,
  hidden,
  outputs: outputsFor(version),
});

/**
 * A network of an older version as the current shape: the outputs it lacks (they go at the end) get zero weights
 * and biases, so they answer 0, which plays as the older version did. Weights already of the current shape, or of
 * no known one, come back as they are (the shape checks say what's wrong).
 */
export function widenWeights(weights: readonly number[], hidden: number, toVersion: number = INPUT_VERSION): number[] {
  const to = shapeOf(hidden, toVersion);
  if (weights.length === weightCount(to)) return [...weights];
  // only within a family (1–4, 5): another family's outputs mean other things
  const version = NETWORK_VERSIONS.find((candidate) => sameFamily(candidate, toVersion) && weightCount(shapeOf(hidden, candidate)) === weights.length);
  if (version === undefined) return [...weights];
  const from = shapeOf(hidden, version);
  const { inputs: I, outputs: O } = from;
  const N = to.outputs;
  const pad = (count: number) => new Array<number>(count).fill(0);
  if (!hidden) {
    // [O × I weights][O biases]: output o's weights are a row, so the new rows go after the last
    return [...weights.slice(0, O * I), ...pad((N - O) * I), ...weights.slice(O * I), ...pad(N - O)];
  }
  // [h × I][h][h × O, hidden-major: unit j's weights to every output][O biases]
  const firstLayer = I * hidden + hidden;
  const second: number[] = [];
  for (let j = 0; j < hidden; j++) second.push(...weights.slice(firstLayer + j * O, firstLayer + (j + 1) * O), ...pad(N - O));
  return [...weights.slice(0, firstLayer), ...second, ...weights.slice(firstLayer + hidden * O), ...pad(N - O)];
}

/**
 * A network's weights with some outputs' biases nudged (#416: "what if it bought dearer units"), and a label
 * for them ("dear+2, group+0.5"). An output the network's version doesn't have is refused.
 */
export function tweakWeights(
  network: Pick<TnnNetwork, "hidden" | "weights" | "inputVersion">,
  tweak: Record<string, number>,
): { weights: number[]; label: string } {
  const shape = shapeOf(network.hidden, network.inputVersion);
  const weights = [...network.weights];
  const nudges = Object.entries(tweak).filter(([, delta]) => delta !== 0);
  for (const [id, delta] of nudges) {
    const outputs = outputsOf(network.inputVersion);
    const o = outputs.findIndex((output) => output.id === id);
    if (o < 0 || o >= shape.outputs) {
      throw new NetworkMismatchError(`no output “${id}” (its outputs: ${outputs.map((output) => output.id).join(", ")})`);
    }
    weights[outputBiasIndex(shape, o)]! += delta;
  }
  return { weights, label: nudges.map(([id, delta]) => `${id}${delta > 0 ? "+" : ""}${delta}`).join(", ") };
}

/** A training's state saved before the current version: its weights, Adam's moments and its best, widened alike. */
export function widenState(state: EsState, hidden: number, toVersion: number = INPUT_VERSION): EsState {
  if (state.w.length === weightCount(shapeOf(hidden, toVersion))) return state;
  return {
    ...state,
    w: widenWeights(state.w, hidden, toVersion),
    m: widenWeights(state.m, hidden, toVersion),
    v: widenWeights(state.v, hidden, toVersion),
    best: state.best ? { ...state.best, w: widenWeights(state.best.w, hidden, toVersion) } : null,
  };
}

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
  const shape = shapeOf(network.hidden, network.inputVersion);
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
  /** version 5: the playbook its outputs set */
  private readonly playbook: PlaybookCommander | null;

  /** `play`: a test's what-ifs on how the army is placed (policy.ts); trainings and agents have none */
  constructor(
    private readonly network: TnnNetwork,
    private readonly play: PlayOptions = {},
  ) {
    this.shape = checkNetwork(network);
    this.model = network.name;
    this.playbook = network.inputVersion >= 5 ? new PlaybookCommander({ army: [{ share: 1 }] }) : null;
  }

  async decide({ context, situation, instructions }: DecisionInput): Promise<CommanderDecision> {
    const x = features(context, situation, this.network.inputVersion);
    const out = forward(this.shape, this.network.weights, x);
    const outputs = outputsOf(this.network.inputVersion)
      .slice(0, out.length)
      .map((info, index) => `${info.name} ${fixed(out[index]!)}`)
      .join(", ");
    if (this.playbook) {
      // version 5 and 6: the outputs are the playbook's knobs (policy5.ts)
      const decision = this.playbook.play({ context, situation }, planFromOutputs(out, this.network.name, this.network.inputVersion));
      return {
        plan: `Tiny net “${this.network.name}” (${this.shape.inputs} inputs, ${this.shape.hidden || "no"} hidden, ${this.shape.outputs} outputs) setting a playbook.`,
        rationale: `${decision.rationale} Outputs: ${outputs}.`.slice(0, 1200),
        orders: decision.orders,
        reply: instructions.some((instruction) => instruction.fresh) ? TNN_REPLY : "",
      };
    }
    const { orders, shares, notes } = act(context, situation, out, this.memory, this.network.inputVersion, this.play);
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
