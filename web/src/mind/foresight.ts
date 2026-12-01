import { Mlp, randomFrom, type Random } from '../ai/nn';
import { LOOK_SIZE } from '../draw/look';
import { OUTCOME_SIZE, PERCEPT_SIZE } from './percept';

/**
 * Foresight: her model of the world. Given what she perceives of a thing and
 * whether she would touch or taste it, it predicts what will come of it.
 *
 * Several small networks, each with a fixed random prior that it has to learn
 * to overcome (randomised prior functions). Where she has lived through
 * something they agree; where she has not, they do not. How much they disagree
 * is how little she knows — that is what makes something interesting.
 */
export interface Forecast {
  mean: number[];
  /** Disagreement about each part of the outcome. */
  doubt: number[];
}

interface Sample {
  /** What it was about: so many memories of each are kept, however often it happens. */
  key: string;
  x: Float32Array;
  y: Float32Array;
  /** 0: not found out; below 1: only heard about. */
  weight: Float32Array;
}

export interface ForesightData {
  nets: Float32Array[];
  samples: Sample[];
}

const MEMBERS = 5;
const HIDDEN = 28;
const INPUTS = PERCEPT_SIZE + 1;
const PRIOR = 0.55;
/** How much she goes by the mere look of things next to what she senses. */
const LOOK = 0.5;
const KEEP = 600;
const KEEP_EACH = 6;
const BATCH = 12;
const RATE = 0.004;

function input(percept: number[], mouth: boolean): number[] {
  return [...percept.map((v, i) => (i < LOOK_SIZE ? v * LOOK : v)), mouth ? 1 : 0];
}

/** Forget the oldest memory about the same thing, if there are enough, or the oldest of all. */
export function thin<T extends { key: string }>(list: T[], key: string, each: number, all: number): T[] {
  if (list.reduce((n, s) => n + Number(s.key === key), 0) > each) list.splice(list.findIndex((s) => s.key === key), 1);
  if (list.length > all) list.shift();
  return list;
}

export class Foresight {
  private nets: Mlp[];
  private priors: Mlp[];
  private samples: Sample[] = [];
  private rnd: Random;
  /** Changes whenever it has learned, so others can cache forecasts. */
  version = 0;

  constructor(seed: number) {
    this.rnd = randomFrom(seed ^ 0x51ed);
    const sizes = [INPUTS, HIDDEN, OUTCOME_SIZE];
    this.nets = Array.from({ length: MEMBERS }, (_, i) => new Mlp(sizes, randomFrom(seed + i * 101 + 1), 1, 0.1));
    this.priors = Array.from({ length: MEMBERS }, (_, i) => new Mlp(sizes, randomFrom(seed + i * 101 + 57), 1.4, 1));
  }

  predict(percept: number[], mouth: boolean): Forecast {
    const x = input(percept, mouth);
    const mean = new Array<number>(OUTCOME_SIZE).fill(0);
    const square = new Array<number>(OUTCOME_SIZE).fill(0);
    for (let m = 0; m < MEMBERS; m++) {
      const y = this.run(m, x);
      for (let k = 0; k < OUTCOME_SIZE; k++) {
        mean[k] += y[k] / MEMBERS;
        square[k] += (y[k] * y[k]) / MEMBERS;
      }
    }
    const doubt = mean.map((v, k) => Math.sqrt(Math.max(0, square[k] - v * v)));
    return { mean: mean.map((v) => Math.min(1, Math.max(0, v))), doubt };
  }

  /** Remember how something turned out. `trust` below 1: she only heard so. */
  remember(key: string, percept: number[], mouth: boolean, outcome: Array<number | null>, trust = 1): void {
    this.samples.push({
      key,
      x: Float32Array.from(input(percept, mouth)),
      y: Float32Array.from(outcome, (v) => v ?? 0),
      weight: Float32Array.from(outcome, (v) => (v === null ? 0 : trust)),
    });
    this.samples = thin(this.samples, key, KEEP_EACH, KEEP);
  }

  /** Go over a few memories. */
  rehearse(): void {
    const n = this.samples.length;
    if (!n) return;
    const d = new Float32Array(OUTCOME_SIZE);
    for (let m = 0; m < MEMBERS; m++) {
      for (let b = 0; b < BATCH; b++) {
        // half of them recent: new things are learned quickly, old ones not forgotten
        const back = this.rnd() < 0.5 ? Math.min(n, 12) : n;
        const s = this.samples[n - 1 - Math.floor(this.rnd() * back)];
        const y = this.run(m, s.x);
        for (let k = 0; k < OUTCOME_SIZE; k++) d[k] = (y[k] - s.y[k]) * s.weight[k];
        this.nets[m].backward(d);
      }
      this.nets[m].step(RATE);
    }
    this.version++;
  }

  save(): ForesightData {
    return { nets: this.nets.map((n) => n.weights), samples: this.samples };
  }

  load(data: ForesightData): void {
    if (!data.nets.every((w, i) => this.nets[i]?.load(w))) return;
    this.samples = data.samples;
    this.version++;
  }

  /** Network plus its fixed prior. */
  private run(m: number, x: ArrayLike<number>): number[] {
    const prior = this.priors[m].forward(x);
    const out = this.nets[m].forward(x);
    const y = new Array<number>(OUTCOME_SIZE);
    for (let k = 0; k < OUTCOME_SIZE; k++) y[k] = out[k] + PRIOR * prior[k];
    return y;
  }
}
