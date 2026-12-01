import type { Emotion } from '../character/emotions';
import { best, type GptEngine } from './gpt';
import { GptCpu } from './gptCpu';
import { GptGpu } from './gptGpu';
import { fetchManifest, fetchModel, fetchTokenizer, type Manifest } from './load';
import { Speaker } from './speaker';
import { Tokenizer } from './tokenizer';

/** Her language model runs in here, so the world never has to wait for it. */
export type ToWorker = { type: 'load'; base: string } | { type: 'prepare'; prompt: string } | { type: 'say'; id: number; prompt: string } | { type: 'stop' };
export type FromWorker =
  | { type: 'ready'; what: string }
  | { type: 'failed'; why: string }
  | { type: 'emotion'; id: number; emotion: Emotion }
  | { type: 'text'; id: number; text: string }
  | { type: 'done'; id: number };

/** The speech bubble writes about this many tokens per second. */
const FAST_ENOUGH = 8;
const TRIAL = 8;

const scope = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
let speaker: Speaker | null = null;
/** Only the newest request counts. */
let current = 0;
let ahead = '';
let queue: Promise<void> = Promise.resolve();

const millions = (name: string) => parseInt(name, 10);

async function speedOf(engine: GptEngine): Promise<number> {
  let token = best(await engine.read([1, 2, 3, 4], 0));
  const start = performance.now();
  for (let i = 0; i < TRIAL; i++) token = best(await engine.read([token], 4 + i));
  return (TRIAL * 1000) / (performance.now() - start);
}

/** The largest model that is fast enough on this device's graphics; otherwise the smallest on the processor. */
async function load(base: string): Promise<void> {
  const manifest: Manifest = await fetchManifest(base);
  const sizes = Object.keys(manifest).sort((a, b) => millions(b) - millions(a));
  const smallest = sizes[sizes.length - 1];
  const data = await fetchTokenizer(base, manifest[smallest].id);
  const tokenizer = new Tokenizer(data);
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  for (const size of adapter ? sizes : []) {
    try {
      const { config, weights } = await fetchModel(base, manifest[size]);
      const engine = await GptGpu.create(config, weights);
      if (!engine) break;
      const speed = await speedOf(engine);
      if (speed < FAST_ENOUGH) {
        engine.dispose();
        continue;
      }
      speaker = new Speaker(engine, config, tokenizer, data.special);
      scope.postMessage({ type: 'ready', what: `${size}, graphics, ${speed.toFixed(0)} tokens/s` });
      return;
    } catch (err) {
      console.warn(`${size} on the graphics card:`, err);
    }
  }
  const { config, weights } = await fetchModel(base, manifest[smallest]);
  const engine = new GptCpu(config, weights);
  const speed = await speedOf(engine);
  speaker = new Speaker(engine, config, tokenizer, data.special);
  scope.postMessage({ type: 'ready', what: `${smallest}, processor, ${speed.toFixed(0)} tokens/s` });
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
}

scope.onmessage = (e) => {
  const m = e.data;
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
      if (m.type === 'load') await load(m.base);
      else if (m.type === 'say') await say(m.id, m.prompt);
      // only the newest, and only if nothing more important came up
      else if (ahead === m.prompt) await speaker?.prepare(m.prompt);
    } catch (err) {
      if (m.type === 'say') scope.postMessage({ type: 'done', id: m.id });
      else scope.postMessage({ type: 'failed', why: err instanceof Error ? err.message : String(err) });
    }
  };
  queue = queue.then(work);
};
