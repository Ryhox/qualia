// How fast the processor engine reads a prompt and writes: node, real model. Run like tests/llama.ts.
import { readFileSync } from 'node:fs';
import { GptCpu } from '../src/ai/gptCpu';
import { parseModel, type Manifest } from '../src/ai/load';

const models = `${process.argv[2] ?? '..'}/web/public/models`;
const manifest = JSON.parse(readFileSync(`${models}/models.json`, 'utf8')) as Manifest;
const entry = Object.values(manifest)[0];
const parts = Array.from({ length: entry.parts ?? 1 }, (_, i) => readFileSync(`${models}/${entry.file}.${i}`));
const all = Buffer.concat(parts);
const { config, weights } = parseModel(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer);
const engine = new GptCpu(config, weights);
console.log('fast path:', engine.fast);
const prompt = Array.from({ length: 256 }, (_, i) => 100 + ((i * 37) % 5000));
let t = performance.now();
await engine.read(prompt, 0);
console.log(`read 256 tokens: ${(256000 / (performance.now() - t)).toFixed(0)} tokens/s`);
t = performance.now();
for (let i = 0; i < 16; i++) await engine.read([200 + i], 256 + i);
console.log(`write: ${(16000 / (performance.now() - t)).toFixed(1)} tokens/s`);
