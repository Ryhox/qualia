/**
 * The shape of her language model, and its weights as small integers.
 * Two kinds of decoder:
 * - 'gpt' (our own): pre-norm, learned positions, LayerNorm, GELU, tied embedding.
 * - 'llama' (the ready-made one, SmolLM2): RMSNorm, rotary positions, fewer key/value
 *   heads than query heads, SwiGLU, tied embedding.
 */
export interface GptConfig {
  name: string;
  vocab: number;
  d: number;
  layers: number;
  heads: number;
  context: number;
  /** Bits per weight. */
  bits: 4 | 8;
  /** 'gpt' if not given. */
  arch?: 'gpt' | 'llama';
  /** Key/value heads (llama); as many as heads if not given. */
  kvHeads?: number;
  /** Width of the MLP (llama); 4 × d if not given. */
  ffn?: number;
  ropeTheta?: number;
  /** Of the norms: 1e-5 if not given. */
  eps?: number;
}

export const SIZES: Record<'60M' | '30M' | '6M', Omit<GptConfig, 'bits'>> = {
  '60M': { name: '60M', vocab: 8192, d: 768, layers: 8, heads: 12, context: 2048 },
  '30M': { name: '30M', vocab: 8192, d: 512, layers: 8, heads: 8, context: 2048 },
  '6M': { name: '6M', vocab: 8192, d: 256, layers: 5, heads: 4, context: 2048 },
};

/** Width of one attention head. */
export const HEAD = 64;

export const isLlama = (c: GptConfig): boolean => c.arch === 'llama';
export const kvHeadsOf = (c: GptConfig): number => c.kvHeads ?? c.heads;
export const ffnOf = (c: GptConfig): number => c.ffn ?? 4 * c.d;
export const epsOf = (c: GptConfig): number => c.eps ?? 1e-5;
/** Rows of the qkv matrix: all queries, then the keys, then the values. */
export const qkvRows = (c: GptConfig): number => (c.heads + 2 * kvHeadsOf(c)) * HEAD;

/** A matrix of small integers, one scale per row (output), and a bias per row. */
export interface Matrix {
  rows: number;
  cols: number;
  /** Row by row. 8 bits: 4 per word, little end first. 4 bits: 8 per word, the low nibbles of the 4 bytes first. */
  words: Uint32Array<ArrayBuffer>;
  /** Scale and bias per row, interleaved. */
  scale: Float32Array<ArrayBuffer>;
}

export interface Layer {
  /** Scale and shift of the two norms, interleaved (RMSNorm: the shift is 0). */
  norm1: Float32Array<ArrayBuffer>;
  norm2: Float32Array<ArrayBuffer>;
  qkv: Matrix;
  proj: Matrix;
  /** llama: the gate rows, then the up rows. */
  up: Matrix;
  down: Matrix;
}

export interface GptWeights {
  embed: Matrix;
  /** Learned positions (gpt); empty for llama. */
  positions: Float32Array<ArrayBuffer>;
  layers: Layer[];
  norm: Float32Array<ArrayBuffer>;
}

export function parameters(c: GptConfig): number {
  const ffn = ffnOf(c);
  const mlp = isLlama(c) ? 3 * ffn * c.d : 2 * ffn * c.d;
  // norms (and for gpt the biases)
  const small = isLlama(c) ? 2 * c.d : 13 * c.d;
  const perLayer = qkvRows(c) * c.d + c.heads * HEAD * c.d + mlp + small;
  return c.vocab * c.d + (isLlama(c) ? 0 : c.context * c.d) + c.layers * perLayer + 2 * c.d;
}

/** Weights as she is born: random. */
export function randomWeights(c: GptConfig, seed = 1): GptWeights {
  let s = seed >>> 0 || 1;
  const word = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return s >>> 0;
  };
  const unit = () => word() / 4294967296;
  const matrix = (rows: number, cols: number, gain: number): Matrix => {
    const words = new Uint32Array((rows * cols * c.bits) / 32);
    for (let i = 0; i < words.length; i++) words[i] = word();
    const scale = new Float32Array(rows * 2);
    const base = (gain / Math.sqrt(cols)) * (c.bits === 8 ? 1 : 1 / 8);
    for (let r = 0; r < rows; r++) scale[r * 2] = base * (0.8 + unit() * 0.4);
    return { rows, cols, words, scale };
  };
  const norm = () => {
    const n = new Float32Array(c.d * 2);
    for (let i = 0; i < c.d; i++) n[i * 2] = 0.9 + unit() * 0.2;
    return n;
  };
  const llama = isLlama(c);
  const positions = new Float32Array(llama ? 0 : c.context * c.d);
  for (let i = 0; i < positions.length; i++) positions[i] = (unit() - 0.5) * 0.4;
  const ffn = ffnOf(c);
  return {
    embed: matrix(c.vocab, c.d, Math.sqrt(c.d)),
    positions,
    layers: Array.from({ length: c.layers }, () => ({
      norm1: norm(),
      norm2: norm(),
      qkv: matrix(qkvRows(c), c.d, 1.2),
      proj: matrix(c.d, c.heads * HEAD, 0.8),
      up: matrix(llama ? 2 * ffn : ffn, c.d, 1.2),
      down: matrix(c.d, ffn, 0.8),
    })),
    norm: norm(),
  };
}

/** Rotary positions (llama): cos and sin for every position and pair, as PyTorch computes them in 32 bits. */
export function ropeTable(c: GptConfig): Float32Array<ArrayBuffer> {
  const half = HEAD / 2;
  const theta = c.ropeTheta ?? 10000;
  const table = new Float32Array(c.context * half * 2);
  for (let p = 0; p < c.context; p++) {
    for (let i = 0; i < half; i++) {
      const inv = Math.fround(1 / Math.fround(theta ** Math.fround((2 * i) / HEAD)));
      const angle = Math.fround(p * inv);
      table[(p * half + i) * 2] = Math.cos(angle);
      table[(p * half + i) * 2 + 1] = Math.sin(angle);
    }
  }
  return table;
}

/** What runs it: reads tokens at a position (all earlier ones stay in its cache) and scores every possible next one. */
export interface GptEngine {
  read(tokens: number[], position: number): Promise<Float32Array>;
  dispose(): void;
}

/** The most likely one. */
export function best(scores: Float32Array): number {
  let top = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[top]) top = i;
  return top;
}
