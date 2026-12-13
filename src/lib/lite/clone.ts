import { forward } from "./brain";

/**
 * #945, a network cloned from a script: its weights fitted to what the script said (its outputs) from what it saw (its
 * inputs), by gradient descent (Adam) on the squared error of the outputs, in `forward`'s layout (inputs → one tanh
 * hidden layer → tanh outputs; the first input is the bias, 1). The scripts speak the networks' language
 * (`SeatScript`), so a scripted battle is a dataset; evolution then starts from the clone instead of from nothing.
 * Pure: no I/O.
 */

export interface CloneOptions {
  hidden: number;
  /** passes over the samples */
  epochs: number;
  /** samples a step */
  batch: number;
  /** Adam's step */
  rate: number;
  random: () => number;
  /** the start (a network of this size to refine), else small random weights */
  start?: Float32Array;
  /**
   * #945: how much each output's error counts (absent: alike). A script's buying scores barely move, so alike they're
   * fitted loosely, and a small error flips which kind it buys (G.1 bought a fifth of the Column's howitzers)
   */
  outputWeights?: ArrayLike<number>;
}

export interface CloneFit {
  params: Float32Array;
  /** the mean squared error over all outputs, before and after */
  before: number;
  after: number;
  /** per output: the variance of the target (what a constant would miss) and the clone's mean squared error */
  outputs: { variance: number; error: number }[];
}

/** a script's output beyond what tanh reaches is fitted as this (its sign and "fully" are what count) */
const REACH = 0.97;

const gaussian = (random: () => number) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

export function cloneParamCount(inputs: number, outputs: number, hidden: number): number {
  return inputs * hidden + (hidden + 1) * outputs;
}

/** The mean squared error of `params` on the samples, per output. */
export function cloneErrors(params: Float32Array, hidden: number, inputs: Float32Array[], targets: Float32Array[]): number[] {
  const outputs = targets[0]?.length ?? 0;
  const scratch = new Float32Array(hidden);
  const out = new Float32Array(outputs);
  const sums = new Array<number>(outputs).fill(0);
  for (let s = 0; s < inputs.length; s++) {
    forward(params, hidden, inputs[s]!, scratch, out);
    for (let o = 0; o < outputs; o++) {
      const target = Math.max(-REACH, Math.min(REACH, targets[s]![o]!));
      sums[o]! += (out[o]! - target) ** 2;
    }
  }
  return sums.map((sum) => sum / Math.max(1, inputs.length));
}

/** Fits a network to the samples (`inputs[i]` → `targets[i]`). */
export function fitClone(inputs: Float32Array[], targets: Float32Array[], options: CloneOptions): CloneFit {
  const n = inputs.length;
  if (!n) throw new Error("no samples to fit");
  const I = inputs[0]!.length;
  const O = targets[0]!.length;
  const H = options.hidden;
  const size = cloneParamCount(I, O, H);
  let params: Float32Array;
  if (options.start) {
    if (options.start.length !== size) throw new Error(`a start of ${options.start.length} weights for a network of ${size}`);
    params = Float32Array.from(options.start);
  } else {
    params = new Float32Array(size);
    const scale = 1 / Math.sqrt(I);
    for (let i = 0; i < I * H; i++) params[i] = gaussian(options.random) * scale;
    for (let i = I * H; i < size; i++) params[i] = gaussian(options.random) * 0.1;
  }
  const clamp = targets.map((t) => Float32Array.from(t, (v) => Math.max(-REACH, Math.min(REACH, v))));
  const mean = (errors: number[]) => errors.reduce((a, b) => a + b, 0) / Math.max(1, errors.length);
  const before = mean(cloneErrors(params, H, inputs, clamp));

  // Adam
  const m = new Float64Array(size);
  const v = new Float64Array(size);
  const grad = new Float64Array(size);
  const hiddenOut = new Float64Array(H);
  const out = new Float64Array(O);
  const dOut = new Float64Array(O);
  const dHidden = new Float64Array(H);
  const order = Array.from({ length: n }, (_, i) => i);
  const b1 = 0.9, b2 = 0.999, eps = 1e-8;
  const weightOf = (o: number) => options.outputWeights?.[o] ?? 1;
  let step = 0;
  const base = I * H;
  for (let epoch = 0; epoch < options.epochs; epoch++) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(options.random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    for (let start = 0; start < n; start += options.batch) {
      const end = Math.min(n, start + options.batch);
      grad.fill(0);
      for (let k = start; k < end; k++) {
        const x = inputs[order[k]!]!;
        const t = clamp[order[k]!]!;
        for (let h = 0; h < H; h++) {
          let sum = 0;
          const row = h * I;
          for (let i = 0; i < I; i++) sum += params[row + i]! * x[i]!;
          hiddenOut[h] = Math.tanh(sum);
        }
        dHidden.fill(0);
        for (let o = 0; o < O; o++) {
          const row = base + o * (H + 1);
          let sum = params[row + H]!;
          for (let h = 0; h < H; h++) sum += params[row + h]! * hiddenOut[h]!;
          out[o] = Math.tanh(sum);
          // d(mean squared error)/d(pre-activation): 2 (y − t) (1 − y²) / O
          dOut[o] = (weightOf(o) * 2 * (out[o]! - t[o]!) * (1 - out[o]! * out[o]!)) / O;
          for (let h = 0; h < H; h++) {
            grad[row + h]! += dOut[o]! * hiddenOut[h]!;
            dHidden[h]! += dOut[o]! * params[row + h]!;
          }
          grad[row + H]! += dOut[o]!;
        }
        for (let h = 0; h < H; h++) {
          const dPre = dHidden[h]! * (1 - hiddenOut[h]! * hiddenOut[h]!);
          if (dPre === 0) continue;
          const row = h * I;
          for (let i = 0; i < I; i++) grad[row + i]! += dPre * x[i]!;
        }
      }
      const count = end - start;
      step++;
      const c1 = 1 - b1 ** step, c2 = 1 - b2 ** step;
      for (let p = 0; p < size; p++) {
        const g = grad[p]! / count;
        m[p] = b1 * m[p]! + (1 - b1) * g;
        v[p] = b2 * v[p]! + (1 - b2) * g * g;
        params[p]! -= (options.rate * (m[p]! / c1)) / (Math.sqrt(v[p]! / c2) + eps);
      }
    }
  }
  const errors = cloneErrors(params, H, inputs, clamp);
  const outputs = Array.from({ length: O }, (_, o) => {
    let sum = 0, sq = 0;
    for (const t of clamp) {
      sum += t[o]!;
      sq += t[o]! * t[o]!;
    }
    return { variance: sq / n - (sum / n) ** 2, error: errors[o]! };
  });
  return { params, before, after: mean(errors), outputs };
}

/**
 * #945: weights that make each output's error count by how little it varies (the inverse of its variance, from 1 to
 * `most`, the most varied output 1): a nearly constant output, a script's buying score, is fitted as closely as the rest.
 */
export function varianceWeights(targets: Float32Array[], most = 50): number[] {
  const n = targets.length;
  const O = targets[0]?.length ?? 0;
  const variances = Array.from({ length: O }, (_, o) => {
    let sum = 0, sq = 0;
    for (const t of targets) {
      sum += t[o]!;
      sq += t[o]! * t[o]!;
    }
    return Math.max(1e-6, sq / Math.max(1, n) - (sum / Math.max(1, n)) ** 2);
  });
  const top = Math.max(...variances);
  return variances.map((variance) => Math.min(most, Math.max(1, top / variance)));
}

/**
 * #945: how often the network would pick what the script picked among `outputs` (the highest of them: a commander's
 * buying scores, the kind it buys next), on the recorded inputs: the measure that matters for a choice, not the error.
 */
export function choiceAgreement(params: Float32Array, hidden: number, inputs: Float32Array[], targets: Float32Array[], outputs: readonly number[]): number {
  if (!inputs.length || !outputs.length) return 1;
  const scratch = new Float32Array(hidden);
  const out = new Float32Array(targets[0]!.length);
  const argmax = (values: ArrayLike<number>) => outputs.reduce((best, o) => (values[o]! > values[best]! ? o : best), outputs[0]!);
  let same = 0;
  for (let s = 0; s < inputs.length; s++) {
    forward(params, hidden, inputs[s]!, scratch, out);
    if (argmax(out) === argmax(targets[s]!)) same++;
  }
  return same / inputs.length;
}
