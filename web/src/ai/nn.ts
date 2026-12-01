/**
 * A small neural network from scratch: fully connected, tanh, linear output,
 * trained with Adam. Everything she learns while she lives runs on this.
 */
export type Random = () => number;

export function randomFrom(seed: number): Random {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normal(rnd: Random): number {
  return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
}

const B1 = 0.9;
const B2 = 0.999;
/** Gradient norm limit per step. */
const CLIP = 1;

export class Mlp {
  /** All weights in one array: per layer the matrix (row by row), then the biases. */
  readonly weights: Float32Array<ArrayBuffer>;
  private grad: Float32Array;
  private m: Float32Array;
  private v: Float32Array;
  private acts: Float32Array[];
  private steps = 0;
  private batch = 0;

  /** `gain`: spread of the hidden weights; `outGain`: spread of the output weights. */
  constructor(readonly sizes: readonly number[], rnd: Random, gain = 1, outGain = 0.5) {
    let n = 0;
    for (let l = 1; l < sizes.length; l++) n += sizes[l] * (sizes[l - 1] + 1);
    this.weights = new Float32Array(n);
    this.grad = new Float32Array(n);
    this.m = new Float32Array(n);
    this.v = new Float32Array(n);
    this.acts = sizes.map((s) => new Float32Array(s));
    let o = 0;
    for (let l = 1; l < sizes.length; l++) {
      const last = l === sizes.length - 1;
      const sd = (last ? outGain : gain) / Math.sqrt(sizes[l - 1]);
      for (let k = 0; k < sizes[l] * sizes[l - 1]; k++) this.weights[o++] = normal(rnd) * sd;
      for (let k = 0; k < sizes[l]; k++) this.weights[o++] = last ? 0 : normal(rnd) * 0.3;
    }
  }

  /** The result is overwritten by the next call. */
  forward(x: ArrayLike<number>): Float32Array {
    const { sizes, acts, weights } = this;
    acts[0].set(x);
    let o = 0;
    for (let l = 1; l < sizes.length; l++) {
      const from = acts[l - 1];
      const to = acts[l];
      const bias = o + sizes[l] * sizes[l - 1];
      for (let j = 0; j < sizes[l]; j++) {
        let sum = weights[bias + j];
        for (let k = 0; k < sizes[l - 1]; k++) sum += weights[o++] * from[k];
        to[j] = l === sizes.length - 1 ? sum : Math.tanh(sum);
      }
      o = bias + sizes[l];
    }
    return acts[sizes.length - 1];
  }

  /** Backpropagate dLoss/dOutput for the input of the last `forward`. */
  backward(dOut: ArrayLike<number>): void {
    const { sizes, acts, weights, grad } = this;
    let end = weights.length;
    let d = Float32Array.from(dOut);
    for (let l = sizes.length - 1; l > 0; l--) {
      const start = end - sizes[l] * (sizes[l - 1] + 1);
      const bias = end - sizes[l];
      const from = acts[l - 1];
      const below = new Float32Array(sizes[l - 1]);
      for (let j = 0; j < sizes[l]; j++) {
        if (d[j] === 0) continue;
        grad[bias + j] += d[j];
        const row = start + j * sizes[l - 1];
        for (let k = 0; k < sizes[l - 1]; k++) {
          grad[row + k] += d[j] * from[k];
          below[k] += d[j] * weights[row + k];
        }
      }
      if (l > 1) for (let k = 0; k < below.length; k++) below[k] *= 1 - from[k] * from[k];
      d = below;
      end = start;
    }
    this.batch++;
  }

  /** One Adam step with everything since the last one. */
  step(rate: number): void {
    if (!this.batch) return;
    const { grad, m, v, weights } = this;
    let norm = 0;
    for (let i = 0; i < grad.length; i++) {
      grad[i] /= this.batch;
      norm += grad[i] * grad[i];
    }
    const k = Math.min(1, CLIP / (Math.sqrt(norm) + 1e-8));
    this.steps++;
    const c1 = 1 - B1 ** this.steps;
    const c2 = 1 - B2 ** this.steps;
    for (let i = 0; i < grad.length; i++) {
      const g = grad[i] * k;
      m[i] = B1 * m[i] + (1 - B1) * g;
      v[i] = B2 * v[i] + (1 - B2) * g * g;
      weights[i] -= (rate * (m[i] / c1)) / (Math.sqrt(v[i] / c2) + 1e-6);
      grad[i] = 0;
    }
    this.batch = 0;
  }

  load(weights: Float32Array): boolean {
    if (weights.length !== this.weights.length) return false;
    this.weights.set(weights);
    return true;
  }
}
