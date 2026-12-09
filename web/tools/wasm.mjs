// Builds web/src/ai/matvecWasm.ts from matvec.wat: node tools/wasm.mjs (needs the wabt package: npm i -D wabt)
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(process.env.WABT_FROM ?? import.meta.url);
const wabt = await require('wabt')();
const src = new URL('../src/ai/matvec.wat', import.meta.url);
const mod = wabt.parseWat('matvec.wat', readFileSync(src, 'utf8'), { simd: true });
const { buffer } = mod.toBinary({});
writeFileSync(
  new URL('../src/ai/matvecWasm.ts', import.meta.url),
  `// Made by tools/wasm.mjs from matvec.wat: do not edit.\nexport const MATVEC_WASM = '${Buffer.from(buffer).toString('base64')}';\n`,
);
console.log(`matvec: ${buffer.length} bytes`);
