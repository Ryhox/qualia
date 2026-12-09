import { best, parameters, randomWeights, SIZES, type GptConfig, type GptEngine } from './ai/gpt';
import { GptCpu } from './ai/gptCpu';
import { GptGpu } from './ai/gptGpu';
import { fetchManifest, fetchModel } from './ai/load';

/**
 * How fast would her language model be on this device? Random weights: it
 * would only talk nonsense, but it takes exactly as long as the trained one.
 */
interface Result {
  what: string;
  load: number;
  /** Seconds to read a typical prompt. */
  read: number;
  /** Tokens per second while she speaks. */
  speed: number;
}

const PROMPT = 256;
const REPLY = 48;
/** The speech bubble types about this many tokens per second. */
const BUBBLE = 8;
const PATIENCE = 1.5;

const out = document.getElementById('out')!;
const go = document.getElementById('go') as HTMLButtonElement;

function say(text: string, className = ''): HTMLElement {
  const p = document.createElement('p');
  p.textContent = text;
  p.className = className;
  out.append(p);
  return p;
}

const breathe = () => new Promise<void>((r) => setTimeout(r, 30));
const promptTokens = (c: GptConfig, n: number) => Array.from({ length: n }, (_, i) => (i * 7919 + 13) % c.vocab);

async function measure(what: string, c: GptConfig, make: () => Promise<GptEngine | null>): Promise<Result | null> {
  const line = say(`${what} …`);
  await breathe();
  try {
    const t0 = performance.now();
    const engine = await make();
    if (!engine) {
      line.textContent = `${what}: not available`;
      return null;
    }
    await engine.read(promptTokens(c, 8), 0); // warm up
    const t1 = performance.now();
    let token = best(await engine.read(promptTokens(c, PROMPT), 0));
    const t2 = performance.now();
    let n = 0;
    while (n < REPLY && performance.now() - t2 < 12000) {
      token = best(await engine.read([token], PROMPT + n));
      n++;
    }
    const t3 = performance.now();
    engine.dispose();
    const r = { what, load: (t1 - t0) / 1000, read: (t2 - t1) / 1000, speed: (n * 1000) / (t3 - t2) };
    line.textContent = `${what}: reads the prompt in ${r.read.toFixed(2)} s, speaks ${r.speed.toFixed(1)} tokens/s`;
    line.className = r.speed >= BUBBLE && r.read <= PATIENCE ? 'good' : 'slow';
    return r;
  } catch (err) {
    line.textContent = `${what}: failed (${err instanceof Error ? err.message.slice(0, 160) : String(err)})`;
    line.className = 'slow';
    return null;
  }
}

/** Do both engines compute the same? Largest difference of their scores, relative to the spread of the scores. */
const LLAMA_CHECK = { arch: 'llama', kvHeads: 1, ffn: 192, ropeTheta: 100000, heads: 3, d: 192 } as const;
/** The shape of the ready-made model (SmolLM2-135M). */
const READY: Omit<GptConfig, 'bits'> = { name: '135M', arch: 'llama', vocab: 49170, d: 576, layers: 30, heads: 9, kvHeads: 3, ffn: 1536, context: 2048, ropeTheta: 100000 };

export async function compare(bits: 4 | 8, llama = false): Promise<number> {
  const c: GptConfig = { name: 'check', vocab: 512, d: 128, layers: 2, heads: 2, context: 64, bits, ...(llama ? LLAMA_CHECK : {}) };
  const weights = randomWeights(c, 5);
  const gpu = await GptGpu.create(c, weights);
  if (!gpu) return NaN;
  const cpu = new GptCpu(c, weights);
  await gpu.read(promptTokens(c, 9), 0);
  await cpu.read(promptTokens(c, 9), 0);
  const a = await gpu.read([77], 9);
  const b = await cpu.read([77], 9);
  gpu.dispose();
  const spread = Math.max(...b) - Math.min(...b);
  return a.reduce((worst, v, i) => Math.max(worst, Math.abs(v - b[i])), 0) / spread;
}

async function run(): Promise<void> {
  go.disabled = true;
  out.replaceChildren();
  const results: Result[] = [];
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  if (!adapter) say(isSecureContext ? 'No WebGPU here: processor only.' : 'No WebGPU, because this page is not on https or localhost: processor only.', 'slow');
  else {
    say(`Graphics: ${[adapter.info?.vendor, adapter.info?.architecture, adapter.info?.description].filter(Boolean).join(' ') || 'unknown'}`);
    for (const llama of [false, true]) {
      for (const bits of [8, 4] as const) {
        const d = await compare(bits, llama).catch((err: unknown) => {
          say(String(err), 'slow');
          return NaN;
        });
        say(`Check ${llama ? 'llama' : 'gpt'}, ${bits} bit: graphics and processor differ by ${(d * 100).toFixed(4)} %`, d < 0.001 ? 'good' : 'slow');
      }
    }
    for (const bits of [8, 4] as const) {
      const c: GptConfig = { ...READY, bits };
      const mb = (parameters(c) * bits) / 8 / 1e6;
      const r = await measure(`135M, graphics, ${bits} bit, ${mb.toFixed(0)} MB`, c, () => GptGpu.create(c, randomWeights(c)));
      if (r) results.push(r);
    }
    for (const size of ['60M', '6M'] as const) {
      const c: GptConfig = { ...SIZES[size], bits: 4 };
      const mb = (parameters(c) * 0.5) / 1e6;
      const r = await measure(`${size}, graphics, ${mb.toFixed(0)} MB`, c, () => GptGpu.create(c, randomWeights(c)));
      if (r) results.push(r);
    }
  }
  const ready: GptConfig = { ...READY, bits: 8 };
  const r = await measure('135M, processor, 8 bit', ready, () => Promise.resolve(new GptCpu(ready, randomWeights(ready))));
  if (r) results.push(r);
  const fits = results.find((x) => x.speed >= BUBBLE && x.read <= PATIENCE);
  say(fits ? `Best for this device: ${fits.what}` : 'Too slow for all sizes.', 'verdict');
  say(navigator.userAgent, 'agent');
  (window as unknown as { results: Result[] }).results = results;
  go.disabled = false;
}

/** The real model: does the graphics card compute what the processor does, over a long prompt and then token by token? */
async function checkReal(): Promise<void> {
  const line = say('Real model: loading …');
  try {
    const manifest = await fetchManifest(import.meta.env.BASE_URL);
    const name = Object.keys(manifest)[0];
    const { config, weights } = await fetchModel(import.meta.env.BASE_URL, manifest[name]);
    const gpu = await GptGpu.create(config, weights);
    if (!gpu) {
      line.textContent = 'Real model: no WebGPU';
      return;
    }
    const cpu = new GptCpu(config, weights);
    const tokens = promptTokens(config, 150);
    let worst = 0;
    let same = true;
    const diff = (a: Float32Array, b: Float32Array) => {
      const spread = Math.max(...b) - Math.min(...b);
      worst = Math.max(worst, a.reduce((w, v, i) => Math.max(w, Math.abs(v - b[i])), 0) / spread);
      same &&= best(a) === best(b);
    };
    diff(await gpu.read(tokens, 0), await cpu.read(tokens, 0));
    let token = 1234;
    for (let i = 0; i < 6; i++) {
      const a = await gpu.read([token], 150 + i);
      diff(a, await cpu.read([token], 150 + i));
      token = best(a);
    }
    gpu.dispose();
    // the processor alone, as on a device without WebGPU
    const slow = new GptCpu(config, weights);
    let t = performance.now();
    await slow.read(tokens, 0);
    const read = (performance.now() - t) / 1000;
    t = performance.now();
    for (let i = 0; i < 8; i++) await slow.read([1234 + i], 150 + i);
    const each = (performance.now() - t) / 8000;
    line.textContent =
      `Real model ${name}: graphics and processor differ by ${(worst * 100).toFixed(4)} % at most, same choices: ${same}. ` +
      `Processor only (${slow.fast ? 'SIMD' : 'plain JS'}): ${(150 / read).toFixed(0)} prompt tokens/s, ${(1 / each).toFixed(1)} tokens/s writing`;
    line.className = worst < 0.002 && same ? 'good' : 'slow';
  } catch (err) {
    line.textContent = `Real model: failed (${err instanceof Error ? err.message : String(err)})`;
    line.className = 'slow';
  }
}

go.addEventListener('click', () => void run());
document.getElementById('real')?.addEventListener('click', () => void checkReal());
(window as unknown as { checkReal: unknown }).checkReal = checkReal;
