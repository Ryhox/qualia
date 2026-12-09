import type { Emotion } from '../character/emotions';
import { best, type GptConfig, type GptEngine, type GptWeights } from './gpt';
import { GptCpu } from './gptCpu';
import { GptGpu } from './gptGpu';
import { fetchManifest, fetchModel, fetchTokenizer, holdDownloads, isKept, type Manifest, type ModelEntry } from './load';
import { block } from './chatFormat';
import { Speaker, type Format } from './speaker';
import { Tokenizer, type TokenizerData } from './tokenizer';

/** Her language model runs in here, so the world never has to wait for it. */
export type ToWorker = { type: 'load'; base: string; only?: string } | { type: 'go' } | { type: 'prepare'; prompt: string } | { type: 'say'; id: number; prompt: string } | { type: 'stop' };
export type FromWorker =
  | { type: 'ready'; what: string; context: number; upgraded?: boolean }
  | { type: 'failed'; why: string }
  /** While loading: which voice, bytes so far of all (from this device's cache or the net), then waking up (on what). */
  | { type: 'progress'; stage: 'download' | 'waking'; size: string; done: number; total: number; cached: boolean; on?: 'graphics' | 'processor' }
  /** What was said before is read: the next answer starts at once. */
  | { type: 'prepared' }
  | { type: 'emotion'; id: number; emotion: Emotion }
  | { type: 'text'; id: number; text: string }
  | { type: 'done'; id: number };

/** The speech bubble writes about this many tokens per second. */
const FAST_ENOUGH = 8;
const TRIAL = 8;
/** Reading her whole prompt again (after a reload, or when old talk is let go) should take about this long at most. */
const REREAD_SECONDS = 6;
/** The prompt never gets shorter than this (system lines, memory, state, your line and her answer). */
const SHORTEST = 1200;

const scope = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
let speaker: Speaker | null = null;
/** Only the newest request counts. */
let current = 0;
let ahead = '';
let queue: Promise<void> = Promise.resolve();

const millions = (name: string) => parseInt(name, 10);

/** Tokens a second while reading a prompt (in the chunks the speaker uses). */
async function readSpeedOf(engine: GptEngine): Promise<number> {
  const tokens = Array.from({ length: 48 }, (_, i) => 100 + i);
  await engine.read(tokens.slice(0, 8), 0);
  let fastest = 0;
  for (let round = 0; round < 2; round++) {
    const start = performance.now();
    await engine.read(tokens, 8 + round * tokens.length);
    fastest = Math.max(fastest, (tokens.length * 1000) / (performance.now() - start));
  }
  return fastest;
}

/** How much of the conversation this device can keep in view: as much as it can read again quickly. */
function contextFor(config: GptConfig, readSpeed: number): number {
  // the conversation is kept read; when it outgrows the context its older half goes, and only the newer half
  // (plus memory and state, about 500 tokens) is read again: that is what has to fit in REREAD_SECONDS
  return Math.round(Math.min(config.context, Math.max(SHORTEST, 2 * readSpeed * REREAD_SECONDS - 500)));
}

async function speedOf(engine: GptEngine): Promise<number> {
  let token = best(await engine.read([1, 2, 3, 4], 0));
  let fastest = 0;
  // best of two: one busy moment of the device should not decide
  for (let round = 0; round < 2; round++) {
    const start = performance.now();
    for (let i = 0; i < TRIAL; i++) token = best(await engine.read([token], 4 + round * TRIAL + i));
    fastest = Math.max(fastest, (TRIAL * 1000) / (performance.now() - start));
  }
  return fastest;
}

function formatOf(entry: ModelEntry): Format {
  if (entry.format !== 'chat') return { end: '<end>', prefix: '' };
  return { end: '<|im_end|>', prefix: block('system', entry.system ?? '') };
}

function speakerFor(engine: GptEngine, config: GptConfig, entry: ModelEntry, data: TokenizerData): Speaker {
  return new Speaker(engine, config, new Tokenizer(data), data.special, formatOf(entry));
}

/** A bigger model is only tried when the smallest writes at least this fast on the graphics card. */
const UPGRADE_AT = 22;
/** And it is only kept if it writes at least this fast itself (the island is drawn at the same time); the bubble writes 8 a second. */
const BIG_ENOUGH = 9;

type Loaded = { config: GptConfig; weights: GptWeights };

/** Puts a model on the graphics card and measures it; null if it does not run there or is too slow. */
async function onGraphics(size: string, model: Loaded, entry: ModelEntry, data: TokenizerData, least: number) {
  const engine = await GptGpu.create(model.config, model.weights);
  if (!engine) return null;
  const speed = await speedOf(engine);
  if (speed < least) {
    engine.dispose();
    return null;
  }
  const reading = await readSpeedOf(engine);
  return {
    engine,
    speed,
    speaker: speakerFor(engine, model.config, entry, data),
    ready: { type: 'ready', what: `${size}, graphics, ${speed.toFixed(0)} tokens/s, reads ${reading.toFixed(0)}/s`, context: contextFor(model.config, reading) } as FromWorker,
  };
}

let engineNow: GptEngine | null = null;

/**
 * The smallest model first (a quick download), on the graphics card if it is
 * fast enough there, otherwise on the processor. A bigger one that is already
 * kept from an earlier visit is tried first; on a fast graphics card a bigger
 * one is downloaded in the background and takes over between two answers.
 */
async function load(base: string, only?: string): Promise<void> {
  const all: Manifest = await fetchManifest(base);
  // ?voice=135M in the address: only that size (for testing)
  const manifest: Manifest = only && all[only] ? { [only]: all[only] } : all;
  const sizes = Object.keys(manifest).sort((a, b) => millions(a) - millions(b));
  const smallest = sizes[0];
  const bigger = sizes.slice(1).reverse();
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  const fetchOne = async (size: string, show = true): Promise<Loaded> => {
    const entry = manifest[size];
    if (!show) return fetchModel(base, entry);
    const cached = await isKept(base, entry);
    let last = 0;
    const progress = (done: number, total: number) => {
      // a few times a second is enough for the loading screen
      const now = performance.now();
      if (done < total && now - last < 120) return;
      last = now;
      scope.postMessage({ type: 'progress', stage: 'download', size, done, total, cached });
    };
    progress(0, entry.bytes);
    const model = await fetchModel(base, entry, progress);
    waking(size, entry.bytes, cached, adapter ? 'graphics' : 'processor');
    return model;
  };
  const waking = (size: string, total: number, cached: boolean, on: 'graphics' | 'processor') =>
    scope.postMessage({ type: 'progress', stage: 'waking', size, done: total, total, cached, on });
  const tokenizer = (size: string) => fetchTokenizer(base, manifest[size]);

  if (adapter) {
    // a bigger one that is already on this device: no download, only the question of speed
    for (const size of bigger) {
      if (!(await isKept(base, manifest[size]))) continue;
      try {
        const [model, data] = await Promise.all([fetchOne(size), tokenizer(size)]);
        const got = await onGraphics(size, model, manifest[size], data, BIG_ENOUGH);
        if (got) {
          speaker = got.speaker;
          engineNow = got.engine;
          scope.postMessage(got.ready);
          return;
        }
      } catch (err) {
        console.warn(`${size} on the graphics card:`, err);
      }
    }
    try {
      const [model, data] = await Promise.all([fetchOne(smallest), tokenizer(smallest)]);
      const got = await onGraphics(smallest, model, manifest[smallest], data, FAST_ENOUGH);
      if (got) {
        speaker = got.speaker;
        engineNow = got.engine;
        scope.postMessage(got.ready);
        if (got.speed >= UPGRADE_AT && bigger.length && roomy()) void upgrade(bigger[bigger.length - 1], fetchOne, tokenizer, manifest);
        return;
      }
    } catch (err) {
      console.warn(`${smallest} on the graphics card:`, err);
    }
  }
  const [{ config, weights }, data] = await Promise.all([fetchOne(smallest), tokenizer(smallest)]);
  waking(smallest, manifest[smallest].bytes, true, 'processor');
  const engine = new GptCpu(config, weights);
  const speed = await speedOf(engine);
  const reading = await readSpeedOf(engine);
  speaker = speakerFor(engine, config, manifest[smallest], data);
  engineNow = engine;
  // the processor reads more slowly: a shorter conversation is kept in view (the rest stays in her memory)
  scope.postMessage({ type: 'ready', what: `${smallest}, processor, ${speed.toFixed(0)} tokens/s, reads ${reading.toFixed(0)}/s`, context: contextFor(config, reading) });
}

/** Not on a phone's data plan or a device short of memory: the bigger voice is a large download. */
function roomy(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean; effectiveType?: string; type?: string } };
  const net = nav.connection;
  if (net?.saveData || net?.type === 'cellular' || (net?.effectiveType && net.effectiveType !== '4g')) return false;
  return (nav.deviceMemory ?? 8) >= 8;
}

/** In the background: download the bigger model, and let it take over if it is fast enough here. */
async function upgrade(size: string, fetchOne: (size: string, show?: boolean) => Promise<Loaded>, tokenizer: (size: string) => Promise<TokenizerData>, manifest: Manifest): Promise<void> {
  try {
    const [model, data] = await Promise.all([fetchOne(size, false), tokenizer(size)]);
    // measured in the queue, so it never runs while she is speaking
    queue = queue.then(async () => {
      const got = await onGraphics(size, model, manifest[size], data, BIG_ENOUGH);
      if (!got) return;
      engineNow?.dispose();
      speaker = got.speaker;
      engineNow = got.engine;
      scope.postMessage({ ...(got.ready as Extract<FromWorker, { type: 'ready' }>), upgraded: true });
    });
  } catch (err) {
    console.warn(`${size}: stays with the smaller voice`, err);
  }
}

async function say(id: number, prompt: string): Promise<void> {
  if (speaker && id === current) {
    await speaker.say(prompt, {
      emotion: (emotion) => scope.postMessage({ type: 'emotion', id, emotion }),
      text: (text) => scope.postMessage({ type: 'text', id, text }),
      stopped: () => id !== current,
    });
  }
  scope.postMessage({ type: 'done', id });
  // what was said is read now too
  if (id === current) scope.postMessage({ type: 'prepared' });
}

/** The page says when the world's own files are in; downloading her starts then (or after a while anyway). */
let go: () => void = () => undefined;
holdDownloads(
  new Promise<void>((resolve) => {
    go = resolve;
    setTimeout(resolve, 10000);
  }),
);

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'go') {
    go();
    return;
  }
  if (m.type === 'stop') {
    current = 0;
    return;
  }
  if (m.type === 'say') {
    current = m.id;
    ahead = '';
  }
  if (m.type === 'prepare') ahead = m.prompt;
  const work = async () => {
    try {
      if (m.type === 'load') await load(m.base, m.only);
      else if (m.type === 'say') await say(m.id, m.prompt);
      // only the newest, and only if nothing more important came up
      else if (ahead === m.prompt) {
        await speaker?.prepare(m.prompt, () => ahead !== m.prompt);
        if (ahead === m.prompt) scope.postMessage({ type: 'prepared' });
      }
    } catch (err) {
      if (m.type === 'say') scope.postMessage({ type: 'done', id: m.id });
      else scope.postMessage({ type: 'failed', why: err instanceof Error ? err.message : String(err) });
    }
  };
  queue = queue.then(work);
};
