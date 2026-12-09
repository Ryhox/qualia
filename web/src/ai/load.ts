import { ffnOf, HEAD, isLlama, qkvRows, type GptConfig, type GptWeights, type Layer, type Matrix } from './gpt';
import type { TokenizerData } from './tokenizer';

/** Gets her language model (written by training/export_weights.py) and keeps it, so it is only downloaded once. */
export interface ModelEntry {
  file: string;
  bytes: number;
  /** Changes whenever the weights do. */
  id: string;
  /** In this many files (`file`.0, `file`.1, …), if given. */
  parts?: number;
  /** Its own tokenizer file (models/tokenizer.json if not given). */
  tokenizer?: string;
  /** 'chat': the ready-made model's prompt format (promptBuilder.ts); our own format if not given. */
  format?: 'chat';
  /** The first lines of every chat prompt. */
  system?: string;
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

export async function fetchTokenizer(base: string, entry: ModelEntry): Promise<TokenizerData> {
  const r = await kept(`${base}models/${entry.tokenizer ?? 'tokenizer.json'}?${entry.id}`);
  return (await r.json()) as TokenizerData;
}

/** `progress(bytes so far, of all)` while it downloads (only the first time: then it is kept). */
export async function fetchModel(base: string, entry: ModelEntry, progress?: (done: number, total: number) => void): Promise<Model> {
  // big ones come in parts (no file of the site may be too large)
  const files = entry.parts ? Array.from({ length: entry.parts }, (_, i) => `${entry.file}.${i}`) : [entry.file];
  const out = new Uint8Array(entry.bytes);
  let at = 0;
  for (const file of files) {
    const r = await kept(`${base}models/${file}?${entry.id}`);
    at = await readInto(r, out, at, (n) => progress?.(n, entry.bytes));
  }
  if (at !== entry.bytes) throw new Error('the model file has the wrong size');
  return parseModel(out.buffer);
}

async function readInto(r: Response, out: Uint8Array, at: number, progress: (done: number) => void): Promise<number> {
  if (!r.body) {
    const all = new Uint8Array(await r.arrayBuffer());
    if (at + all.length > out.length) throw new Error('the model file has the wrong size');
    out.set(all, at);
    progress(at + all.length);
    return at + all.length;
  }
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return at;
    if (at + value.length > out.length) throw new Error('the model file has the wrong size');
    out.set(value, at);
    at += value.length;
    progress(at);
  }
}

/** Is the whole model already kept on this device (no download needed)? */
export async function isKept(base: string, entry: ModelEntry): Promise<boolean> {
  const cache = await openCache();
  if (!cache) return false;
  const files = entry.parts ? Array.from({ length: entry.parts }, (_, i) => `${entry.file}.${i}`) : [entry.file];
  for (const file of files) if (!(await cache.match(`${base}models/${file}?${entry.id}`))) return false;
  return true;
}

/** Downloads (not what is in the cache) wait for this: the world's own files come first. */
let gate: Promise<void> = Promise.resolve();
export function holdDownloads(until: Promise<void>): void {
  gate = until;
}

/** From the cache if it is in there; a new version throws the old one out. */
async function kept(url: string): Promise<Response> {
  const cache = await openCache();
  const found = await cache?.match(url);
  if (found) return found;
  await gate;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  if (cache) {
    const path = new URL(r.url).pathname;
    for (const old of await cache.keys()) if (new URL(old.url).pathname === path) await cache.delete(old);
    // not waited for: the download is read (and shown) while it is being kept
    void cache.put(url, r.clone()).catch(() => undefined); // no room: it will be downloaded again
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
  const llama = isLlama(config);
  const ffn = ffnOf(config);
  const embed = matrix(vocab, d);
  const positions = floats(llama ? 0 : context * d);
  const list: Layer[] = [];
  for (let i = 0; i < layers; i++) {
    list.push({
      norm1: floats(d * 2),
      norm2: floats(d * 2),
      qkv: matrix(qkvRows(config), d),
      proj: matrix(d, config.heads * HEAD),
      up: matrix(llama ? 2 * ffn : ffn, d),
      down: matrix(d, ffn),
    });
  }
  const weights: GptWeights = { embed, positions, layers: list, norm: floats(d * 2) };
  if (at !== buffer.byteLength) throw new Error('the model file has the wrong size');
  return { config, weights };
}
