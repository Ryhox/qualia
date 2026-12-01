import { Mlp, randomFrom, type Random } from '../ai/nn';
import { BODY_KEYS, type BodyState } from '../engine/body';

/**
 * Will: decides what to do. For everything she could do right now it estimates
 * how good that would be in the long run: what she foresees, plus what a
 * network has learned from how it went before (Q-learning over actions that
 * take their time, measured against how life goes on average). No rule says "eat when hungry" or "sleep when tired"; a
 * newborn does random things and finds out what helps.
 */
export const DEEDS = ['stand', 'stroll', 'sit', 'sleep', 'hop', 'touch', 'eat', 'ask', 'backOff'] as const;
export type Deed = (typeof DEEDS)[number];

/** Something she could do, as the will sees it. */
export interface Choice {
  deed: Deed;
  /** What she foresees of it (0 for deeds without a thing). */
  foreseen: number;
  novelty: number;
  pain: number;
  food: number;
  /** Metres to walk. */
  distance: number;
}

interface Step {
  x: Float32Array;
  /** The foreseen part, which the network only corrects. */
  base: number;
  reward: number;
  seconds: number;
  /** Everything she could do afterwards. */
  next: Float32Array[];
  nextBase: number[];
}

export interface WillData {
  usual: number;
  net: Float32Array;
  steps: Step[];
}

const INPUTS = BODY_KEYS.length + 1 + DEEDS.length + 5;
const HIDDEN = 32;
const KEEP = 400;
const BATCH = 16;
const RATE = 0.002;
/** Seconds ahead that matter. */
const HORIZON = 500;
/** How fast her idea of an average life follows (per second). */
const ADAPT = 1 / 600;
/** How freely she tries things that seem less good; a body in need makes her restless. */
const WHIM = 0.08;
const RESTLESS = 0.035;
const TARGET_EVERY = 60;

export class Will {
  private net: Mlp;
  private target: Mlp;
  private steps: Step[] = [];
  private rnd: Random;
  private trained = 0;
  /** Reward per second that she is used to. */
  private usual = 0;
  private open: { x: Float32Array; base: number } | null = null;
  /** The last decision, for looking into her head. */
  last: Array<{ choice: Choice; value: number; chance: number; name?: string }> = [];

  constructor(seed: number) {
    this.rnd = randomFrom(seed ^ Date.now());
    const sizes = [INPUTS, HIDDEN, 1];
    this.net = new Mlp(sizes, randomFrom(seed + 4242), 1.2, 0.25);
    this.target = new Mlp(sizes, randomFrom(seed + 4242), 1.2, 0.25);
  }

  /** Pick one. `reward` and `seconds`: how it went since the last pick. */
  decide(choices: Choice[], body: BodyState, night: boolean, need: number, reward: number, seconds: number): number {
    const xs = choices.map((c) => this.encode(c, body, night));
    const bases = choices.map((c) => c.foreseen);
    if (this.open) {
      this.usual += (reward / Math.max(seconds, 0.5) - this.usual) * (1 - Math.exp(-seconds * ADAPT));
      this.steps.push({ ...this.open, reward, seconds, next: xs, nextBase: bases });
      if (this.steps.length > KEEP) this.steps.shift();
    }
    const values = xs.map((x, i) => bases[i] + this.net.forward(x)[0]);
    const best = Math.max(...values);
    const whim = WHIM + RESTLESS * need;
    const odds = values.map((v) => Math.exp((v - best) / whim));
    const sum = odds.reduce((a, b) => a + b, 0);
    let pick = 0;
    for (let r = this.rnd() * sum - odds[0]; r > 0 && pick < odds.length - 1; ) r -= odds[++pick];
    this.open = { x: xs[pick], base: bases[pick] };
    this.last = choices.map((choice, i) => ({ choice, value: values[i], chance: odds[i] / sum }));
    return pick;
  }

  rehearse(): void {
    const n = this.steps.length;
    if (n < 4) return;
    for (let b = 0; b < BATCH; b++) {
      const s = this.steps[Math.floor(this.rnd() * n)];
      let best = -Infinity;
      for (let i = 0; i < s.next.length; i++) best = Math.max(best, s.nextBase[i] + this.target.forward(s.next[i])[0]);
      const goal = s.reward - this.usual * s.seconds + Math.exp(-s.seconds / HORIZON) * Math.max(-3, Math.min(3, best)) - s.base;
      const d = this.net.forward(s.x)[0] - goal;
      this.net.backward([Math.max(-1, Math.min(1, d))]);
    }
    this.net.step(RATE);
    if (++this.trained % TARGET_EVERY === 0) this.target.load(this.net.weights);
  }

  save(): WillData {
    return { usual: this.usual, net: this.net.weights, steps: this.steps };
  }

  load(data: WillData): void {
    if (!this.net.load(data.net)) return;
    this.target.load(data.net);
    this.usual = data.usual;
    this.steps = data.steps;
  }

  private encode(c: Choice, body: BodyState, night: boolean): Float32Array {
    return Float32Array.from([
      ...BODY_KEYS.map((k) => body[k] * 2 - 0.6),
      night ? 1 : -0.3,
      ...DEEDS.map((d) => (d === c.deed ? 1 : 0)),
      c.foreseen,
      c.novelty,
      c.pain,
      c.food,
      c.distance / 12,
    ]);
  }
}
