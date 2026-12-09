import { epsOf, ffnOf, HEAD, isLlama, kvHeadsOf, qkvRows, ropeTable, type GptConfig, type GptEngine, type GptWeights, type Matrix } from './gpt';
import { MATVEC_WASM } from './matvecWasm';

/** The model on the processor: works everywhere, slower. Also the reference the GPU engine is checked against. */
interface Table {
  rows: number;
  cols: number;
  w: Int8Array;
  scale: Float32Array;
  /** Where weights and scales lie in the WebAssembly memory, if it is used. */
  at?: { w: number; scale: number };
}

/** Tokens read at once while reading a prompt. */
const GROUP = 4;

type MatVec = (w: number, x: number, out: number, scale: number, rows: number, cols: number, unit: number) => void;

/**
 * The multiplications in WebAssembly with SIMD (matvec.wat), several times as fast
 * as plain JavaScript; all weights are copied into its memory once.
 */
class Simd {
  readonly f32: Float32Array;
  readonly i8: Int8Array;
  private top = 0;

  private constructor(readonly memory: WebAssembly.Memory, readonly matvec: MatVec, readonly matvec4: MatVec) {
    this.f32 = new Float32Array(memory.buffer);
    this.i8 = new Int8Array(memory.buffer);
  }

  /** null where there is no WebAssembly SIMD. */
  static create(bytes: number): Simd | null {
    try {
      const code = Uint8Array.from(atob(MATVEC_WASM), (c) => c.charCodeAt(0));
      if (!WebAssembly.validate(code)) return null;
      const memory = new WebAssembly.Memory({ initial: Math.ceil(bytes / 65536) + 1, maximum: 65536 });
      const instance = new WebAssembly.Instance(new WebAssembly.Module(code), { env: { memory } });
      return new Simd(memory, instance.exports.matvec as MatVec, instance.exports.matvec4 as MatVec);
    } catch {
      return null;
    }
  }

  /** Room for `bytes`, 16-byte aligned: its offset. */
  take(bytes: number): number {
    const at = this.top;
    this.top += Math.ceil(bytes / 16) * 16;
    if (this.top > this.memory.buffer.byteLength) throw new Error('wasm memory too small');
    return at;
  }

  keep(t: Table): Table {
    const w = this.take(t.w.length);
    this.i8.set(t.w, w);
    const scale = this.take(t.scale.byteLength);
    this.f32.set(t.scale, scale / 4);
    return { ...t, w: this.i8.subarray(w, w + t.w.length), at: { w, scale } };
  }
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
  private llama: boolean;
  /** Width of all queries, and of the keys (or values). */
  private qw: number;
  private kw: number;
  private ffn: number;
  private eps: number;
  private rope: Float32Array | null;
  private simd: Simd | null = null;
  private xAt = 0;
  private outAt = 0;

  constructor(private c: GptConfig, private weights: GptWeights) {
    this.unit = c.bits === 8 ? 1 / 127 : 1;
    this.llama = isLlama(c);
    this.qw = c.heads * HEAD;
    this.kw = kvHeadsOf(c) * HEAD;
    this.ffn = ffnOf(c);
    this.eps = epsOf(c);
    this.rope = this.llama ? ropeTable(c) : null;
    this.embed = unpack(weights.embed, c.bits);
    this.layers = weights.layers.map((l) => ({
      qkv: unpack(l.qkv, c.bits),
      proj: unpack(l.proj, c.bits),
      up: unpack(l.up, c.bits),
      down: unpack(l.down, c.bits),
    }));
    const tables = [this.embed, ...this.layers.flatMap((l) => [l.qkv, l.proj, l.up, l.down])];
    const widest = Math.max(...tables.map((t) => Math.max(t.rows, t.cols)));
    this.simd = Simd.create(tables.reduce((n, t) => n + t.w.length + t.scale.byteLength + 32, 0) + 2 * 4 * GROUP * widest + 64);
    if (this.simd) {
      const simd = this.simd;
      this.embed = simd.keep(this.embed);
      this.layers = this.layers.map((l) => ({ qkv: simd.keep(l.qkv), proj: simd.keep(l.proj), up: simd.keep(l.up), down: simd.keep(l.down) }));
      this.xAt = simd.take(GROUP * widest * 4);
      this.outAt = simd.take(GROUP * widest * 4);
    }
    this.keys = weights.layers.map(() => new Float32Array(c.context * this.kw));
    this.values = weights.layers.map(() => new Float32Array(c.context * this.kw));
    this.scores = new Float32Array(c.vocab);
  }

  read(tokens: number[], position: number): Promise<Float32Array> {
    const { c } = this;
    let last = new Float32Array(c.d);
    // a few tokens at a time: every weight is then fetched once for all of them
    for (let at = 0; at < tokens.length; at += GROUP) {
      const xs = tokens.slice(at, at + GROUP).map((token, g) => {
        const x = new Float32Array(c.d);
        const k = this.embed.scale[token * 2] * this.unit;
        const p = position + at + g;
        for (let i = 0; i < c.d; i++) x[i] = this.embed.w[token * c.d + i] * k + (this.llama ? 0 : this.weights.positions[p * c.d + i]);
        return x;
      });
      for (let l = 0; l < c.layers; l++) this.layer(l, xs, position + at);
      last = xs[xs.length - 1];
    }
    this.multiply(this.embed, this.norm(last, this.weights.norm), this.scores);
    return Promise.resolve(this.scores.slice());
  }

  dispose(): void {
    this.keys = [];
    this.values = [];
  }

  /** Is the fast path in use? */
  get fast(): boolean {
    return this.simd !== null;
  }

  private multiply(m: Table, x: Float32Array, out: Float32Array): void {
    const simd = this.simd;
    if (simd && m.at) {
      simd.f32.set(x.subarray(0, m.cols), this.xAt / 4);
      simd.matvec(m.at.w, this.xAt, this.outAt, m.at.scale, m.rows, m.cols, this.unit);
      out.set(simd.f32.subarray(this.outAt / 4, this.outAt / 4 + m.rows));
      return;
    }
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
    if (this.llama) {
      let square = 0;
      for (const v of x) square += v * v;
      const k = 1 / Math.sqrt(square / x.length + this.eps);
      return x.map((v, i) => v * k * n[i * 2]);
    }
    let mean = 0;
    for (const v of x) mean += v / x.length;
    let variance = 0;
    for (const v of x) variance += (v - mean) ** 2 / x.length;
    const k = 1 / Math.sqrt(variance + this.eps);
    return x.map((v, i) => (v - mean) * k * n[i * 2] + n[i * 2 + 1]);
  }

  /** Turns each head's pairs (i, i + 32) by the angle of the position. */
  private rotate(v: Float32Array, from: number, heads: number, pos: number): void {
    const half = HEAD / 2;
    const rope = this.rope!;
    for (let h = 0; h < heads; h++) {
      const o = from + h * HEAD;
      for (let i = 0; i < half; i++) {
        const cos = rope[(pos * half + i) * 2];
        const sin = rope[(pos * half + i) * 2 + 1];
        const a = v[o + i];
        const b = v[o + i + half];
        v[o + i] = a * cos - b * sin;
        v[o + i + half] = b * cos + a * sin;
      }
    }
  }

  /** The same rows times several vectors. */
  private multiplyMany(m: Table, xs: Float32Array[], outs: Float32Array[]): void {
    const simd = this.simd;
    if (simd && m.at && xs.length === GROUP) {
      for (let g = 0; g < GROUP; g++) simd.f32.set(xs[g].subarray(0, m.cols), this.xAt / 4 + g * m.cols);
      simd.matvec4(m.at.w, this.xAt, this.outAt, m.at.scale, m.rows, m.cols, this.unit);
      for (let g = 0; g < GROUP; g++) outs[g].set(simd.f32.subarray(this.outAt / 4 + g * m.rows, this.outAt / 4 + (g + 1) * m.rows));
      return;
    }
    xs.forEach((x, g) => this.multiply(m, x, outs[g]));
  }

  /** Attention of one token at `pos` over everything before it (and itself). */
  private attend(l: number, qkv: Float32Array, pos: number): Float32Array {
    const { heads } = this.c;
    const { qw, kw } = this;
    const keys = this.keys[l];
    const values = this.values[l];
    const mixed = new Float32Array(qw);
    const score = new Float32Array(pos + 1);
    const group = heads / kvHeadsOf(this.c);
    for (let h = 0; h < heads; h++) {
      const kv = Math.floor(h / group) * HEAD;
      const q = h * HEAD;
      let top = -Infinity;
      for (let p = 0; p <= pos; p++) {
        let s = 0;
        const o = p * kw + kv;
        for (let i = 0; i < HEAD; i++) s += qkv[q + i] * keys[o + i];
        score[p] = s / Math.sqrt(HEAD);
        if (score[p] > top) top = score[p];
      }
      let sum = 0;
      for (let p = 0; p <= pos; p++) sum += score[p] = Math.exp(score[p] - top);
      for (let p = 0; p <= pos; p++) {
        const k = score[p] / sum;
        const o = p * kw + kv;
        for (let i = 0; i < HEAD; i++) mixed[q + i] += k * values[o + i];
      }
    }
    return mixed;
  }

  /** One layer for the tokens `xs`, which stand at `pos`, `pos + 1`, …; changes them in place. */
  private layer(l: number, xs: Float32Array[], pos: number): void {
    const { d, heads } = this.c;
    const { qw, kw } = this;
    const net = this.layers[l];
    const w = this.weights.layers[l];
    const n = xs.length;
    const qkvs = xs.map(() => new Float32Array(qkvRows(this.c)));
    this.multiplyMany(net.qkv, xs.map((x) => this.norm(x, w.norm1)), qkvs);
    qkvs.forEach((qkv, g) => {
      if (this.llama) {
        this.rotate(qkv, 0, heads, pos + g);
        this.rotate(qkv, qw, kvHeadsOf(this.c), pos + g);
      }
      this.keys[l].set(qkv.subarray(qw, qw + kw), (pos + g) * kw);
      this.values[l].set(qkv.subarray(qw + kw, qw + 2 * kw), (pos + g) * kw);
    });
    const mixed = qkvs.map((qkv, g) => this.attend(l, qkv, pos + g));
    const outs = xs.map(() => new Float32Array(d));
    this.multiplyMany(net.proj, mixed, outs);
    for (let g = 0; g < n; g++) for (let i = 0; i < d; i++) xs[g][i] += outs[g][i];
    const normed = xs.map((x) => this.norm(x, w.norm2));
    let wide: Float32Array[];
    if (this.llama) {
      const both = xs.map(() => new Float32Array(2 * this.ffn));
      this.multiplyMany(net.up, normed, both);
      // SwiGLU: silu(gate) × up
      wide = both.map((b) => {
        const v = new Float32Array(this.ffn);
        for (let i = 0; i < this.ffn; i++) v[i] = (b[i] / (1 + Math.exp(-b[i]))) * b[this.ffn + i];
        return v;
      });
    } else {
      wide = xs.map(() => new Float32Array(this.ffn));
      this.multiplyMany(net.up, normed, wide);
      // the tanh form of GELU
      for (const v of wide) for (let i = 0; i < v.length; i++) v[i] *= 0.5 * (1 + Math.tanh(0.79788456 * (v[i] + 0.044715 * v[i] ** 3)));
    }
    this.multiplyMany(net.down, wide, outs);
    for (let g = 0; g < n; g++) for (let i = 0; i < d; i++) xs[g][i] += outs[g][i];
  }
}
