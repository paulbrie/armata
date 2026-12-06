/**
 * A tiny neural network: inputs → one hidden layer (tanh) → outputs (linear), or inputs → outputs with no hidden
 * layer (`hidden` 0). Weights in one flat list, layer by layer, in carsim's order:
 *   hidden: [h × I input weights][h biases][h × O output weights][O biases]
 *   none:   [O × I weights][O biases]
 * Pure and deterministic: the same weights and inputs give the same outputs, here and in the trainer.
 */

export interface NetShape {
  inputs: number;
  hidden: number;
  outputs: number;
}

export function weightCount({ inputs: I, hidden: h, outputs: O }: NetShape): number {
  return h ? I * h + h + h * O + O : I * O + O;
}

/** Where output `o`'s bias is in the flat weights. */
export function outputBiasIndex({ inputs: I, hidden: h, outputs: O }: NetShape, o: number): number {
  return (h ? I * h + h + h * O : O * I) + o;
}

/** The outputs for these inputs; `hiddenOut`, when given, receives the hidden layer's activations (for showing). */
export function forward(shape: NetShape, w: readonly number[], x: readonly number[], hiddenOut?: number[]): number[] {
  const { inputs: I, hidden: h, outputs: O } = shape;
  if (w.length !== weightCount(shape)) throw new Error(`the network has ${w.length} weights, its shape wants ${weightCount(shape)}`);
  if (x.length !== I) throw new Error(`the network takes ${I} inputs, got ${x.length}`);
  const out = new Array<number>(O);
  if (!h) {
    for (let o = 0; o < O; o++) {
      let sum = w[O * I + o]!;
      for (let i = 0; i < I; i++) sum += w[o * I + i]! * x[i]!;
      out[o] = sum;
    }
    return out;
  }
  const hid = new Array<number>(h);
  for (let j = 0; j < h; j++) {
    let sum = w[I * h + j]!;
    for (let i = 0; i < I; i++) sum += w[j * I + i]! * x[i]!;
    hid[j] = Math.tanh(sum);
  }
  const w2 = I * h + h;
  for (let o = 0; o < O; o++) {
    let sum = w[w2 + h * O + o]!;
    for (let j = 0; j < h; j++) sum += w[w2 + j * O + o]! * hid[j]!;
    out[o] = sum;
  }
  if (hiddenOut) hiddenOut.splice(0, hiddenOut.length, ...hid);
  return out;
}

/** A seeded random source (mulberry32) with a normal draw: a training's dice, the same for the same seed. */
export interface Dice {
  (): number;
  gauss(): number;
  /** the state to carry on from (a training resumed after a restart rolls on where it stopped) */
  state(): number;
}

export function dice(seed: number): Dice {
  let a = seed >>> 0;
  const next = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Dice;
  next.gauss = () => {
    // Box–Muller; 1 − u keeps the log away from 0
    const u = 1 - next();
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  next.state = () => a;
  return next;
}

/** Small random weights to start from (σ 0.1): every output near 0, so nothing is decided yet. */
export function randomWeights(shape: NetShape, rnd: Dice, sigma = 0.1): number[] {
  return Array.from({ length: weightCount(shape) }, () => sigma * rnd.gauss());
}

/** The weights as links between layers, for drawing (null when they don't fit the shape). */
export function netLinks(shape: NetShape, w: readonly number[]) {
  const { inputs: I, hidden: h, outputs: O } = shape;
  if (w.length !== weightCount(shape)) return null;
  const max = Math.max(1e-9, ...w.map(Math.abs));
  if (!h) {
    return {
      ih: null,
      ho: null,
      io: Array.from({ length: O }, (_, o) => w.slice(o * I, o * I + I)),
      bias: w.slice(O * I),
      max,
    };
  }
  const w2 = I * h + h;
  return {
    ih: Array.from({ length: h }, (_, j) => w.slice(j * I, j * I + I)),
    ho: Array.from({ length: h }, (_, j) => w.slice(w2 + j * O, w2 + j * O + O)),
    io: null,
    bias: w.slice(w2 + h * O),
    max,
  };
}
