import { NETWORK_FILE_FORMAT, NetworkFileSchema, type NetworkFile } from "@/schemas/entities/tnn";
import type { Exam } from "@/lib/armata/tnn/es";
import { INPUTS } from "@/lib/armata/tnn/features";
import { OUTPUTS, outputsFor } from "@/lib/armata/tnn/policy";

/**
 * A kept network as a file anyone can run (#416, the public /networks page): its weights, the inputs it reads and
 * the outputs it gives (in the weights' order, for its version), and how its weights are laid out.
 */

/** How the flat weights are laid out (net.ts): what a reader needs to run them without our code. */
export const WEIGHTS_LAYOUT =
  "One hidden layer (tanh), linear outputs. With h hidden: [h×I input weights, hidden-major: w[j*I+i]] [h biases] " +
  "[h×O output weights: w[I*h+h + j*O+o]] [O biases]. With none: [O×I weights: w[o*I+i]] [O biases].";

/** Seconds of battle between two decisions: what the trainings play (the training form's default). */
export const DECIDE_EVERY_S = 20;

export interface NetworkFileSource {
  id: string;
  name: string;
  hidden: number;
  inputVersion: number;
  weights: number[];
  exam: Exam | null;
  exposedAt: string;
}

export function networkFile(network: NetworkFileSource): NetworkFile {
  return NetworkFileSchema.parse({
    format: NETWORK_FILE_FORMAT,
    formatVersion: 1,
    id: network.id,
    name: network.name,
    inputVersion: network.inputVersion,
    hidden: network.hidden,
    inputs: INPUTS.map(({ id, name, hint }) => ({ id, name, hint })),
    outputs: OUTPUTS.slice(0, outputsFor(network.inputVersion)).map(({ id, name, hint }) => ({ id, name, hint })),
    layout: WEIGHTS_LAYOUT,
    weights: network.weights,
    decideEveryS: DECIDE_EVERY_S,
    exam: network.exam,
    exposedAt: network.exposedAt,
  });
}
