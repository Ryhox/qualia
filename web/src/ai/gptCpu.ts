import { HEAD, type GptConfig, type GptEngine, type GptWeights, type Matrix } from './gpt';

/** The model on the processor: works everywhere, slower. Also the reference the GPU engine is checked against. */
interface Table {
  rows: number;
  cols: number;
  w: Int8Array;
  scale: Float32Array;
}

/** One signed byte per weight. */
function unpack(m: Matrix, bits: 4 | 8): Table {
  const bytes = new Uint8Array(m.words.buffer);
  let w: Int8Array;
  if (bits === 8) {
    w = new Int8Array(m.words.buffer).map((v) => Math.max(v, -127)); // as the GPU does
  } else {
    w = new Int8Array(m.rows * m.cols);
    for (let i = 0, o = 0; i < bytes.length; i += 4, o += 8) {
      for (let k = 0; k < 4; k++) {
        w[o + k] = (bytes[i + k] & 15) - 8;
        w[o + 4 + k] = (bytes[i + k] >> 4) - 8;
      }
    }
  }
  return { rows: m.rows, cols: m.cols, w, scale: m.scale };
}

export class GptCpu implements GptEngine {
  private embed: Table;
  private layers: Array<{ qkv: Table; proj: Table; up: Table; down: Table }>;
  private keys: Float32Array[];
  private values: Float32Array[];
  private scores: Float32Array;
  /** An 8-bit weight of 127 is 1. */
  private unit: number;

  constructor(private c: GptConfig, private weights: GptWeights) {
    this.unit = c.bits === 8 ? 1 / 127 : 1;
    this.embed = unpack(weights.embed, c.bits);
    this.layers = weights.layers.map((l) => ({
      qkv: unpack(l.qkv, c.bits),
      proj: unpack(l.proj, c.bits),
      up: unpack(l.up, c.bits),
      down: unpack(l.down, c.bits),
    }));
    this.keys = weights.layers.map(() => new Float32Array(c.context * c.d));
    this.values = weights.layers.map(() => new Float32Array(c.context * c.d));
    this.scores = new Float32Array(c.vocab);
  }

  read(tokens: number[], position: number): Promise<Float32Array> {
    const { c } = this;
    let x = new Float32Array(c.d);
    tokens.forEach((token, t) => {
      x = new Float32Array(c.d);
      const k = this.embed.scale[token * 2] * this.unit;
      for (let i = 0; i < c.d; i++) x[i] = this.embed.w[token * c.d + i] * k + this.weights.positions[(position + t) * c.d + i];
      for (let l = 0; l < c.layers; l++) this.layer(l, x, position + t);
    });
    this.multiply(this.embed, this.norm(x, this.weights.norm), this.scores);
    return Promise.resolve(this.scores.slice());
  }

  dispose(): void {
    this.keys = [];
    this.values = [];
  }

  private multiply(m: Table, x: Float32Array, out: Float32Array): void {
    const { w, cols, scale } = m;
    for (let r = 0, o = 0; r < m.rows; r++, o += cols) {
      let a = 0;
      let b = 0;
      let d = 0;
      let e = 0;
      for (let k = 0; k < cols; k += 4) {
        a += w[o + k] * x[k];
        b += w[o + k + 1] * x[k + 1];
        d += w[o + k + 2] * x[k + 2];
        e += w[o + k + 3] * x[k + 3];
      }
      out[r] = (a + b + d + e) * this.unit * scale[r * 2] + scale[r * 2 + 1];
    }
  }

  private norm(x: Float32Array, n: Float32Array): Float32Array {
    let mean = 0;
    for (const v of x) mean += v / x.length;
    let variance = 0;
    for (const v of x) variance += (v - mean) ** 2 / x.length;
    const k = 1 / Math.sqrt(variance + 1e-5);
    return x.map((v, i) => (v - mean) * k * n[i * 2] + n[i * 2 + 1]);
  }

  private layer(l: number, x: Float32Array, pos: number): void {
    const { d, heads } = this.c;
    const net = this.layers[l];
    const w = this.weights.layers[l];
    const qkv = new Float32Array(3 * d);
    this.multiply(net.qkv, this.norm(x, w.norm1), qkv);
    this.keys[l].set(qkv.subarray(d, 2 * d), pos * d);
    this.values[l].set(qkv.subarray(2 * d), pos * d);
    const mixed = new Float32Array(d);
    const score = new Float32Array(pos + 1);
    for (let h = 0; h < heads; h++) {
      let top = -Infinity;
      for (let p = 0; p <= pos; p++) {
        let s = 0;
        for (let i = h * HEAD; i < (h + 1) * HEAD; i++) s += qkv[i] * this.keys[l][p * d + i];
        score[p] = s / Math.sqrt(HEAD);
        top = Math.max(top, score[p]);
      }
      let sum = 0;
      for (let p = 0; p <= pos; p++) sum += score[p] = Math.exp(score[p] - top);
      for (let p = 0; p <= pos; p++) {
        const k = score[p] / sum;
        for (let i = h * HEAD; i < (h + 1) * HEAD; i++) mixed[i] += k * this.values[l][p * d + i];
      }
    }
    const out = new Float32Array(d);
    this.multiply(net.proj, mixed, out);
    for (let i = 0; i < d; i++) x[i] += out[i];
    const wide = new Float32Array(4 * d);
    this.multiply(net.up, this.norm(x, w.norm2), wide);
    // the tanh form of GELU
    for (let i = 0; i < wide.length; i++) wide[i] *= 0.5 * (1 + Math.tanh(0.79788456 * (wide[i] + 0.044715 * wide[i] ** 3)));
    this.multiply(net.down, wide, out);
    for (let i = 0; i < d; i++) x[i] += out[i];
  }
}
