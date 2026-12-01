import type { GptConfig, GptWeights, Layer, Matrix } from './gpt';
import type { TokenizerData } from './tokenizer';

/** Gets her language model (written by training/export_weights.py) and keeps it, so it is only downloaded once. */
export interface ModelEntry {
  file: string;
  bytes: number;
  /** Changes whenever the weights do. */
  id: string;
}

/** Which models there are, by size ("60M", "6M", …). */
export type Manifest = Record<string, ModelEntry>;

export interface Model {
  config: GptConfig;
  weights: GptWeights;
}

const CACHE = 'qualia-model';

export async function fetchManifest(base: string): Promise<Manifest> {
  const r = await fetch(`${base}models/models.json`, { cache: 'no-cache' });
  if (!r.ok || !r.headers.get('content-type')?.includes('json')) throw new Error('there is no language model yet');
  return (await r.json()) as Manifest;
}

export async function fetchTokenizer(base: string, id: string): Promise<TokenizerData> {
  const r = await kept(`${base}models/tokenizer.json?${id}`);
  return (await r.json()) as TokenizerData;
}

export async function fetchModel(base: string, entry: ModelEntry): Promise<Model> {
  const r = await kept(`${base}models/${entry.file}?${entry.id}`);
  return parseModel(await r.arrayBuffer());
}

/** From the cache if it is in there; a new version throws the old one out. */
async function kept(url: string): Promise<Response> {
  const cache = await openCache();
  const found = await cache?.match(url);
  if (found) return found;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  if (cache) {
    const path = new URL(r.url).pathname;
    for (const old of await cache.keys()) if (new URL(old.url).pathname === path) await cache.delete(old);
    await cache.put(url, r.clone()).catch(() => undefined); // no room: it will be downloaded again
  }
  return r;
}

async function openCache(): Promise<Cache | null> {
  try {
    return await caches.open(CACHE);
  } catch {
    return null; // not on a secure connection
  }
}

export function parseModel(buffer: ArrayBuffer): Model {
  const head = new DataView(buffer);
  if (head.getUint32(0, false) !== 0x51475054) throw new Error('not a model file');
  const size = head.getUint32(4, true);
  const config = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, size))) as GptConfig;
  let at = 8 + size;
  const floats = (n: number): Float32Array<ArrayBuffer> => {
    const a = new Float32Array(buffer.slice(at, at + n * 4));
    at += n * 4;
    return a;
  };
  const matrix = (rows: number, cols: number): Matrix => {
    const bytes = (rows * cols * config.bits) / 8;
    const words = new Uint32Array(buffer.slice(at, at + bytes));
    at += bytes;
    return { rows, cols, words, scale: floats(rows * 2) };
  };
  const { vocab, d, layers, context } = config;
  const embed = matrix(vocab, d);
  const positions = floats(context * d);
  const list: Layer[] = [];
  for (let i = 0; i < layers; i++) {
    list.push({
      norm1: floats(d * 2),
      norm2: floats(d * 2),
      qkv: matrix(3 * d, d),
      proj: matrix(d, d),
      up: matrix(4 * d, d),
      down: matrix(d, 4 * d),
    });
  }
  const weights: GptWeights = { embed, positions, layers: list, norm: floats(d * 2) };
  if (at !== buffer.byteLength) throw new Error('the model file has the wrong size');
  return { config, weights };
}
