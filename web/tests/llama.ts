// Does the processor engine compute what PyTorch does for the ready-made model, with the same rounded
// weights, and does the tokenizer cut text the same way? Then a few replies.
// First: training/.venv/Scripts/python training/export_llama.py
import { readFileSync } from 'node:fs';
import { best } from '../src/ai/gpt';
import { GptCpu } from '../src/ai/gptCpu';
import { parseModel, type Manifest } from '../src/ai/load';
import { Speaker } from '../src/ai/speaker';
import { Tokenizer } from '../src/ai/tokenizer';
import { block } from '../src/ai/chatFormat';

const root = process.argv[2] ?? '..';
const models = `${root}/web/public/models`;
const manifest = JSON.parse(readFileSync(`${models}/models.json`, 'utf8')) as Manifest;
/** Which size (node llama.mjs <root> 360M); the smallest if not given. */
const size = process.argv[3] ?? Object.keys(manifest)[0];
const entry = manifest[size];
const parts = Array.from({ length: entry.parts ?? 1 }, (_, i) => readFileSync(entry.parts ? `${models}/${entry.file}.${i}` : `${models}/${entry.file}`));
const all = Buffer.concat(parts);
const { config, weights } = parseModel(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer);
const ref = JSON.parse(readFileSync(`${root}/training/data/${size === '135M' ? 'reference_llama.json' : `reference_llama_${size}.json`}`, 'utf8')) as {
  ids: number[];
  last: number[];
  middle: { at: number; logits: number[] };
  texts: Array<{ text: string; ids: number[] }>;
};
const data = JSON.parse(readFileSync(`${models}/${entry.tokenizer}`, 'utf8'));
const tok = new Tokenizer(data);

let ok = true;
for (const t of ref.texts) {
  const ids = tok.encode(t.text);
  const same = ids.join() === t.ids.join() && tok.decode(t.ids) === t.text;
  if (!same) console.log('tokenizer differs:', JSON.stringify(t.text), '\n  ', ids.join(' '), '\n  ', t.ids.join(' '));
  ok &&= same;
}
console.log(`tokenizer: ${ok ? 'same as PyTorch' : 'DIFFERS'}`);

const compare = (scores: Float32Array, want: number[]) => {
  const spread = Math.max(...want) - Math.min(...want);
  return { worst: want.reduce((w, v, i) => Math.max(w, Math.abs(v - scores[i])), 0) / spread, same: best(scores) === want.indexOf(Math.max(...want)) };
};
const engine = new GptCpu(config, weights);
const t0 = performance.now();
// the first part at once, then the rest: the cache must give the same as PyTorch reading it all
const middle = compare(await engine.read(ref.ids.slice(0, ref.middle.at + 1), 0), ref.middle.logits);
const last = compare(await engine.read(ref.ids.slice(ref.middle.at + 1), ref.middle.at + 1), ref.last);
console.log(`${ref.ids.length} tokens in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log(`middle: ${(middle.worst * 100).toFixed(4)} % of the spread, same choice: ${middle.same}`);
console.log(`last: ${(last.worst * 100).toFixed(4)} % of the spread, same choice: ${last.same}`);
ok &&= middle.same && last.same && middle.worst < 0.002 && last.worst < 0.002;

const speaker = new Speaker(engine, config, tok, data.special, { end: '<|im_end|>', prefix: block('system', entry.system ?? '') });
const prompts = [
  block('memory', 'cactus: sharp. it hurt me.') + block('state', 'pain: medium, fear: high, time: day, doing: standing, sees: cactus (close)') + block('user', 'do you want to touch it again?'),
  block('event', 'you show: something small and red') + block('memory', 'nothing yet.') + block('state', 'curious: medium, time: day, doing: standing, sees: something small and red (new, close), tree (far)'),
];
for (const p of prompts) {
  for (let i = 0; i < 2; i++) {
    let text = '';
    let mood = '';
    const t = performance.now();
    await speaker.say(p + '<|im_start|>assistant\n', { emotion: (e) => (mood = e), text: (x) => (text = x), stopped: () => false });
    console.log(`<${mood}> ${text}   (${((performance.now() - t) / 1000).toFixed(1)} s)`);
  }
}
process.exit(ok ? 0 : 1);
