/**
 * The shape of her language model, and its weights as small integers.
 * A plain GPT decoder: pre-norm, learned positions, GELU, tied embedding.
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
}

export const SIZES: Record<'60M' | '30M' | '6M', Omit<GptConfig, 'bits'>> = {
  '60M': { name: '60M', vocab: 8192, d: 768, layers: 8, heads: 12, context: 2048 },
  '30M': { name: '30M', vocab: 8192, d: 512, layers: 8, heads: 8, context: 2048 },
  '6M': { name: '6M', vocab: 8192, d: 256, layers: 5, heads: 4, context: 2048 },
};

/** Width of one attention head. */
export const HEAD = 64;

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
  /** Scale and shift of the two layer norms, interleaved. */
  norm1: Float32Array<ArrayBuffer>;
  norm2: Float32Array<ArrayBuffer>;
  qkv: Matrix;
  proj: Matrix;
  up: Matrix;
  down: Matrix;
}

export interface GptWeights {
  embed: Matrix;
  positions: Float32Array<ArrayBuffer>;
  layers: Layer[];
  norm: Float32Array<ArrayBuffer>;
}

export function parameters(c: GptConfig): number {
  return c.vocab * c.d + c.context * c.d + c.layers * (12 * c.d * c.d + 13 * c.d) + 2 * c.d;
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
  const positions = new Float32Array(c.context * c.d);
  for (let i = 0; i < positions.length; i++) positions[i] = (unit() - 0.5) * 0.4;
  return {
    embed: matrix(c.vocab, c.d, Math.sqrt(c.d)),
    positions,
    layers: Array.from({ length: c.layers }, () => ({
      norm1: norm(),
      norm2: norm(),
      qkv: matrix(3 * c.d, c.d, 1.2),
      proj: matrix(c.d, c.d, 0.8),
      up: matrix(4 * c.d, c.d, 1.2),
      down: matrix(c.d, 4 * c.d, 0.8),
    })),
    norm: norm(),
  };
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
