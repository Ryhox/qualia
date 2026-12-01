// Does the processor engine compute what PyTorch does, with the same rounded weights?
// First: training/.venv/Scripts/python training/export_weights.py
import { readFileSync } from 'node:fs';
import { best } from '../src/ai/gpt';
import { GptCpu } from '../src/ai/gptCpu';
import { parseModel } from '../src/ai/load';
import { Speaker } from '../src/ai/speaker';
import { Tokenizer } from '../src/ai/tokenizer';

const root = process.argv[2] ?? '..';
const size = process.argv[3] ?? '6m';
const file = readFileSync(`${root}/web/public/models/model-${size}.bin`);
const { config, weights } = parseModel(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const ref = JSON.parse(readFileSync(`${root}/training/data/reference.json`, 'utf8')) as { prompt: string; ids: number[]; logits: number[] };
const data = JSON.parse(readFileSync(`${root}/web/public/models/tokenizer.json`, 'utf8'));
const tok = new Tokenizer(data);
const engine = new GptCpu(config, weights);
const scores = await engine.read(ref.ids, 0);
const spread = Math.max(...ref.logits) - Math.min(...ref.logits);
const worst = ref.logits.reduce((w, v, i) => Math.max(w, Math.abs(v - scores[i])), 0) / spread;
const same = best(scores) === ref.logits.indexOf(Math.max(...ref.logits)) && tok.encode(ref.prompt).join() === ref.ids.join();
console.log(`largest difference to PyTorch: ${(worst * 100).toFixed(5)} % of the spread; same choice: ${same}`);

const speaker = new Speaker(engine, config, tok, data.special);
for (let i = 0; i < 4; i++) {
  let text = '';
  let mood = '';
  await speaker.say(ref.prompt, { emotion: (e) => (mood = e), text: (t) => (text = t), stopped: () => false });
  console.log(`<${mood}> ${text}`);
}
process.exit(same && worst < 0.001 ? 0 : 1);
