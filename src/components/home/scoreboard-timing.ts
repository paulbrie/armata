import { forward, initParams } from "@/lib/lite/brain";
import { ARMATA_LAYOUT, armataSlotKinds } from "@/lib/lite/armata/trainer";

/**
 * #868: how long a battlegroup's decision takes, measured in the visitor's own browser: one pass of each of its networks
 * (the commander's and one per kind of unit) at its hidden size. A pass costs the same whatever the weights are, so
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

/** Times one pass of each of a battlegroup's networks at `hidden` (`now`: the clock, ms; `random`: the weights' dice). */
export function timeBattlegroupDecision(hidden: number, now: () => number = () => performance.now(), random: () => number = Math.random): TimedDecision {
  const nets = armataSlotKinds().map((kind) => {
    const shape = ARMATA_LAYOUT.shapeOf(kind);
    const input = new Float32Array(shape.inputs).map(() => random() * 2 - 1);
    return { params: initParams(hidden, random, shape), input, scratch: new Float32Array(hidden), out: new Float32Array(shape.outputs) };
  });
  const passAll = () => {
    for (const net of nets) forward(net.params, hidden, net.input, net.scratch, net.out);
  };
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
  return { ms: batches[Math.floor(BATCHES / 2)]!, networks: nets.length, weights: nets.reduce((sum, net) => sum + net.params.length, 0) };
}
