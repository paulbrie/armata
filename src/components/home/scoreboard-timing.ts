import { forward, initParams } from "@/lib/lite/brain";
import { ARMATA_LAYOUT, armataSlotKinds } from "@/lib/lite/armata/trainer";
import { forward as tinyForward, weightCount, type NetShape } from "@/lib/armata/tnn/net";

/**
 * #868: how long a battlegroup's decision takes, measured in the visitor's own browser: one pass of each of its networks
 * (the commander's and one per kind of unit) at its hidden size (#927: and one tiny net's, the first commander's). A pass costs the same whatever the weights are, so
 * networks of the battlegroup's shapes are timed (its file needn't be downloaded): many passes in a row, a few times
 * over, the median batch divided by its passes.
 */

/** the passes of every network in a batch, at least, and a batch's time at least (a coarse clock reads a span right) */
const MIN_PASSES = 200;
const MIN_BATCH_MS = 15;
const BATCHES = 5;

export interface TimedDecision {
  /** milliseconds for one pass of every network */
  ms: number;
  networks: number;
  weights: number;
}

/**
 * #927: the first tiny net, the one network that commanded a whole army (version 6's 40 inputs, 6 hidden neurons, 17
 * outputs: 365 weights, the blog's T8.10). A test holds it to the commander's own shape (`shapeOf(6, 6)`), not imported
 * for it, so the home page doesn't carry the commander's code.
 */
export const FIRST_TINY_NET: NetShape = { inputs: 40, hidden: 6, outputs: 17 };

/** Times one pass of each of a battlegroup's networks at `hidden` (`now`: the clock, ms; `random`: the weights' dice). */
export function timeBattlegroupDecision(hidden: number, now: () => number = () => performance.now(), random: () => number = Math.random): TimedDecision {
  const nets = armataSlotKinds().map((kind) => {
    const shape = ARMATA_LAYOUT.shapeOf(kind);
    const input = new Float32Array(shape.inputs).map(() => random() * 2 - 1);
    return { params: initParams(hidden, random, shape), input, scratch: new Float32Array(hidden), out: new Float32Array(shape.outputs) };
  });
  const ms = timePasses(() => {
    for (const net of nets) forward(net.params, hidden, net.input, net.scratch, net.out);
  }, now);
  return { ms, networks: nets.length, weights: nets.reduce((sum, net) => sum + net.params.length, 0) };
}

/** #927: times one pass of a tiny net of `shape` (the first one's by default), as its commander plays it (`tnn/net`). */
export function timeTinyNetDecision(shape: NetShape = FIRST_TINY_NET, now: () => number = () => performance.now(), random: () => number = Math.random): TimedDecision {
  const weights = Array.from({ length: weightCount(shape) }, () => random() * 2 - 1);
  const input = Array.from({ length: shape.inputs }, () => random() * 2 - 1);
  let sink = 0;
  const ms = timePasses(() => {
    sink += tinyForward(shape, weights, input)[0]!;
  }, now);
  // its outputs are read, so no engine drops the passes as unused
  if (Number.isNaN(sink)) throw new Error("the tiny net answered NaN");
  return { ms, networks: 1, weights: weights.length };
}

/** One pass's time (ms): many passes in a row, a few batches of them, the median batch divided by its passes. */
function timePasses(passAll: () => void, now: () => number): number {
  // passes enough for a batch to last a readable span on this computer
  let passes = MIN_PASSES;
  for (;;) {
    const start = now();
    for (let pass = 0; pass < passes; pass += 1) passAll();
    if (now() - start >= MIN_BATCH_MS || passes >= 1 << 24) break;
    passes *= 4;
  }
  const batches: number[] = [];
  for (let batch = 0; batch < BATCHES; batch += 1) {
    const start = now();
    for (let pass = 0; pass < passes; pass += 1) passAll();
    batches.push((now() - start) / passes);
  }
  batches.sort((a, b) => a - b);
  return batches[Math.floor(BATCHES / 2)]!;
}
