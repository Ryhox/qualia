import { epsOf, ffnOf, HEAD, isLlama, kvHeadsOf, qkvRows, ropeTable, type GptConfig, type GptEngine, type GptWeights, type Matrix } from './gpt';

// the numbers behind these are fixed by the standard, but TypeScript's DOM types leave them out
declare const GPUBufferUsage: Record<'STORAGE' | 'COPY_SRC' | 'COPY_DST' | 'UNIFORM' | 'MAP_READ', number>;
declare const GPUMapMode: { READ: number };

/**
 * The model on the graphics card (WebGPU), for both architectures of gpt.ts.
 * Weights stay small integers; everything else is 32-bit floats. Keys and
 * values of earlier tokens are kept, so each new token costs only itself.
 */
const HEADER = /* wgsl */ `
struct Step { count: u32, position: u32, }
@group(0) @binding(0) var<uniform> now: Step;
`;

/** Reads a row of small integers times a vector into `name`. Expects w, x, v (first vec4 of the vector); `o`: first word of the row. */
function dotLoop(bits: 4 | 8, cols: number, name: string, o: string): string {
  if (bits === 8) {
    return /* wgsl */ `
  var ${name} = 0.0;
  for (var k = 0u; k < ${cols / 4}u; k += 4u) {
    ${name} += dot(unpack4x8snorm(w[${o} + k]), x[v + k]) + dot(unpack4x8snorm(w[${o} + k + 1u]), x[v + k + 1u])
         + dot(unpack4x8snorm(w[${o} + k + 2u]), x[v + k + 2u]) + dot(unpack4x8snorm(w[${o} + k + 3u]), x[v + k + 3u]);
  }`;
  }
  return /* wgsl */ `
  var ${name} = 0.0;
  for (var k = 0u; k < ${cols / 8}u; k += 2u) {
    let a = w[${o} + k];
    let b = w[${o} + k + 1u];
    ${name} += dot(unpack4x8unorm(a & 0x0f0f0f0fu) * 255.0 - 8.0, x[v + 2u * k]) + dot(unpack4x8unorm((a >> 4u) & 0x0f0f0f0fu) * 255.0 - 8.0, x[v + 2u * k + 1u])
         + dot(unpack4x8unorm(b & 0x0f0f0f0fu) * 255.0 - 8.0, x[v + 2u * k + 2u]) + dot(unpack4x8unorm((b >> 4u) & 0x0f0f0f0fu) * 255.0 - 8.0, x[v + 2u * k + 3u]);
  }`;
}

/** Tokens one thread works on while reading a prompt: each weight is fetched once for all of them. */
const TILE = 4;

/** dotLoop for TILE tokens at once: `${name}0` … `${name}3`, the x vectors start at v0 … v3. */
function dotLoopTiled(bits: 4 | 8, cols: number, name: string, o: string): string {
  const acc = (j: number) => `${name}${j}`;
  const decl = Array.from({ length: TILE }, (_, j) => `var ${acc(j)} = 0.0;`).join(' ');
  if (bits === 8) {
    const add = (j: number) =>
      `${acc(j)} += dot(a0, x[v${j} + k]) + dot(a1, x[v${j} + k + 1u]) + dot(a2, x[v${j} + k + 2u]) + dot(a3, x[v${j} + k + 3u]);`;
    return /* wgsl */ `
  ${decl}
  for (var k = 0u; k < ${cols / 4}u; k += 4u) {
    let a0 = unpack4x8snorm(w[${o} + k]); let a1 = unpack4x8snorm(w[${o} + k + 1u]);
    let a2 = unpack4x8snorm(w[${o} + k + 2u]); let a3 = unpack4x8snorm(w[${o} + k + 3u]);
    ${Array.from({ length: TILE }, (_, j) => add(j)).join(' ')}
  }`;
  }
  const add = (j: number) =>
    `${acc(j)} += dot(a0, x[v${j} + 2u * k]) + dot(a1, x[v${j} + 2u * k + 1u]) + dot(b0, x[v${j} + 2u * k + 2u]) + dot(b1, x[v${j} + 2u * k + 3u]);`;
  return /* wgsl */ `
  ${decl}
  for (var k = 0u; k < ${cols / 8}u; k += 2u) {
    let a = w[${o} + k];
    let b = w[${o} + k + 1u];
    let a0 = unpack4x8unorm(a & 0x0f0f0f0fu) * 255.0 - 8.0; let a1 = unpack4x8unorm((a >> 4u) & 0x0f0f0f0fu) * 255.0 - 8.0;
    let b0 = unpack4x8unorm(b & 0x0f0f0f0fu) * 255.0 - 8.0; let b1 = unpack4x8unorm((b >> 4u) & 0x0f0f0f0fu) * 255.0 - 8.0;
    ${Array.from({ length: TILE }, (_, j) => add(j)).join(' ')}
  }`;
}

/** The same product for TILE tokens per thread (prompt reading). */
function matmulTiledCode(bits: 4 | 8, rows: number, cols: number, o: Product): string {
  const rowWords = (cols * bits) / 32;
  const finish = (j: number) => /* wgsl */ `
  if (t0 + ${j}u < now.count) {
    var out = acc${j} * s[row].x + s[row].y;
    ${o.glu ? `let up = upAcc${j} * s[row + ${rows}u].x + s[row + ${rows}u].y;
    out = out / (1.0 + exp(-out)) * up;` : ''}
    ${o.gelu ? 'out *= 0.5 * (1.0 + tanh(clamp(0.79788456 * (out + 0.044715 * out * out * out), -20.0, 20.0)));' : ''}
    ${o.residual ? `out += r[(t0 + ${j}u) * ${rows}u + row];` : ''}
    y[(t0 + ${j}u) * ${rows}u + row] = out;
  }`;
  return /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> w: array<u32>;
@group(0) @binding(2) var<storage, read> s: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read> x: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> y: array<f32>;
${o.residual ? '@group(0) @binding(5) var<storage, read> r: array<f32>;' : ''}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  let row = g.x;
  let t0 = g.y * ${TILE}u;
  if (row >= ${rows}u || t0 >= now.count) { return; }
  let last = now.count - 1u;
  ${Array.from({ length: TILE }, (_, j) => `let v${j} = min(t0 + ${j}u, last) * ${cols / 4}u;`).join(' ')}
  ${dotLoopTiled(bits, cols, 'acc', `row * ${rowWords}u`)}
  ${o.glu ? dotLoopTiled(bits, cols, 'upAcc', `(row + ${rows}u) * ${rowWords}u`) : ''}
  ${Array.from({ length: TILE }, (_, j) => finish(j)).join('')}
}`;
}

/** What to do with the product: `last`: only the newest token; `glu`: rows are gate then up, out = silu(gate) × up. */
interface Product {
  gelu?: boolean;
  glu?: boolean;
  residual?: boolean;
  last?: boolean;
}

/** `rows`: rows written (for glu: half the rows of the matrix). */
function matmulCode(bits: 4 | 8, rows: number, cols: number, o: Product): string {
  const rowWords = (cols * bits) / 32;
  return /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> w: array<u32>;
@group(0) @binding(2) var<storage, read> s: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read> x: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> y: array<f32>;
${o.residual ? '@group(0) @binding(5) var<storage, read> r: array<f32>;' : ''}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  _ = now.count;
  let row = g.x;
  let t = ${o.last ? 'now.count - 1u' : 'g.y'};
  if (row >= ${rows}u) { return; }
  let v = t * ${cols / 4}u;
  ${dotLoop(bits, cols, 'acc', `row * ${rowWords}u`)}
  var out = acc * s[row].x + s[row].y;
  ${
    o.glu
      ? `${dotLoop(bits, cols, 'upAcc', `(row + ${rows}u) * ${rowWords}u`)}
  let up = upAcc * s[row + ${rows}u].x + s[row + ${rows}u].y;
  out = out / (1.0 + exp(-out)) * up;`
      : ''
  }
  ${o.gelu ? 'out *= 0.5 * (1.0 + tanh(clamp(0.79788456 * (out + 0.044715 * out * out * out), -20.0, 20.0)));' : ''}
  ${o.residual ? `out += r[t * ${rows}u + row];` : ''}
  y[${o.last ? 'row' : `t * ${rows}u + row`}] = out;
}`;
}

/** One workgroup per token; LayerNorm, or RMSNorm for llama. */
const normCode = (d: number, rms: boolean, eps: number) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> n: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> x: array<f32>;
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
var<workgroup> part: array<f32, 64>;
fn total(i: u32, a: f32) -> f32 {
  part[i] = a;
  workgroupBarrier();
  for (var step = 32u; step > 0u; step >>= 1u) {
    if (i < step) { part[i] += part[i + step]; }
    workgroupBarrier();
  }
  let all = part[0];
  workgroupBarrier();
  return all;
}
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) g: vec3<u32>, @builtin(local_invocation_index) i: u32) {
  _ = now.count;
  let o = g.x * ${d}u;
  ${
    rms
      ? `var sq = 0.0;
  for (var k = i; k < ${d}u; k += 64u) { sq += x[o + k] * x[o + k]; }
  let scale = 1.0 / sqrt(total(i, sq) / ${d}.0 + ${eps});
  for (var k = i; k < ${d}u; k += 64u) { y[o + k] = x[o + k] * scale * n[k].x; }`
      : `var sum = 0.0;
  for (var k = i; k < ${d}u; k += 64u) { sum += x[o + k]; }
  let mean = total(i, sum) / ${d}.0;
  var sq = 0.0;
  for (var k = i; k < ${d}u; k += 64u) { let a = x[o + k] - mean; sq += a * a; }
  let scale = 1.0 / sqrt(total(i, sq) / ${d}.0 + ${eps});
  for (var k = i; k < ${d}u; k += 64u) { y[o + k] = (x[o + k] - mean) * scale * n[k].x + n[k].y; }`
  }
}`;

const embedCode = (c: GptConfig) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> w: array<u32>;
@group(0) @binding(2) var<storage, read> s: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read> positions: array<f32>;
@group(0) @binding(4) var<storage, read> tokens: array<u32>;
@group(0) @binding(5) var<storage, read_write> y: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  _ = now.count;
  let i = g.x;
  if (i >= ${c.d}u) { return; }
  let token = tokens[g.y];
  ${
    c.bits === 8
      ? `let a = unpack4x8snorm(w[token * ${c.d / 4}u + i / 4u])[i % 4u];`
      : `let q = w[token * ${c.d / 8}u + i / 8u];
  let a = f32((q >> (8u * (i % 4u) + select(0u, 4u, i % 8u > 3u))) & 15u) - 8.0;`
  }
  y[g.y * ${c.d}u + i] = a * s[token].x${isLlama(c) ? ' + 0.0 * positions[0]' : ` + positions[(now.position + g.y) * ${c.d}u + i]`};
}`;

/** Rotary positions (llama): turns pairs (i, i + 32) of every query and key head, in place. */
const ropeCode = (c: GptConfig) => {
  const heads = c.heads + kvHeadsOf(c);
  const half = HEAD / 2;
  return /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read_write> qkv: array<f32>;
@group(0) @binding(2) var<storage, read> rope: array<vec2<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= ${heads * half}u) { return; }
  let h = g.x / ${half}u;
  let i = g.x % ${half}u;
  let at = g.y * ${qkvRows(c)}u + h * ${HEAD}u + i;
  let turn = rope[(now.position + g.y) * ${half}u + i];
  let a = qkv[at];
  let b = qkv[at + ${half}u];
  qkv[at] = a * turn.x - b * turn.y;
  qkv[at + ${half}u] = b * turn.x + a * turn.y;
}`;
};

/** Keeps the keys and values of the new tokens. */
const keepCode = (c: GptConfig) => {
  const q4 = (c.heads * HEAD) / 4;
  const k4 = (kvHeadsOf(c) * HEAD) / 4;
  return /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> qkv: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> keys: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> values: array<vec4<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= ${k4}u) { return; }
  let place = (now.position + g.y) * ${k4}u + g.x;
  let source = g.y * ${qkvRows(c) / 4}u + g.x;
  keys[place] = qkv[source + ${q4}u];
  values[place] = qkv[source + ${q4 + k4}u];
}`;
};

const scoreCode = (c: GptConfig) => {
  const k4 = (kvHeadsOf(c) * HEAD) / 4;
  const group = c.heads / kvHeadsOf(c);
  return /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> qkv: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> keys: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> scores: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  let p = g.x;
  let t = g.y / ${c.heads}u;
  let head = g.y % ${c.heads}u;
  let h = head * ${HEAD / 4}u;
  let kv = (head / ${group}u) * ${HEAD / 4}u;
  if (p > now.position + t) { return; }
  var a = 0.0;
  for (var i = 0u; i < ${HEAD / 4}u; i++) { a += dot(qkv[t * ${qkvRows(c) / 4}u + h + i], keys[p * ${k4}u + kv + i]); }
  scores[g.y * ${c.context}u + p] = a * ${1 / Math.sqrt(HEAD)};
}`;
};

/** One workgroup per (token, head). */
const softmaxCode = (c: GptConfig) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read_write> scores: array<f32>;
var<workgroup> part: array<f32, 64>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) g: vec3<u32>, @builtin(local_invocation_index) i: u32) {
  let t = g.x / ${c.heads}u;
  let n = now.position + t + 1u;
  let o = g.x * ${c.context}u;
  var top = -3.4e38;
  for (var p = i; p < n; p += 64u) { top = max(top, scores[o + p]); }
  part[i] = top;
  workgroupBarrier();
  for (var step = 32u; step > 0u; step >>= 1u) {
    if (i < step) { part[i] = max(part[i], part[i + step]); }
    workgroupBarrier();
  }
  top = part[0];
  workgroupBarrier();
  var sum = 0.0;
  for (var p = i; p < n; p += 64u) { let e = exp(scores[o + p] - top); scores[o + p] = e; sum += e; }
  part[i] = sum;
  workgroupBarrier();
  for (var step = 32u; step > 0u; step >>= 1u) {
    if (i < step) { part[i] += part[i + step]; }
    workgroupBarrier();
  }
  sum = part[0];
  for (var p = i; p < n; p += 64u) { scores[o + p] /= sum; }
}`;

const mixCode = (c: GptConfig) => {
  const q4 = (c.heads * HEAD) / 4;
  const k4 = (kvHeadsOf(c) * HEAD) / 4;
  const group = c.heads / kvHeadsOf(c);
  return /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> scores: array<f32>;
@group(0) @binding(2) var<storage, read> values: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> y: array<vec4<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= ${q4}u) { return; }
  let head = g.x / ${HEAD / 4}u;
  let v = (head / ${group}u) * ${HEAD / 4}u + g.x % ${HEAD / 4}u;
  let o = (g.y * ${c.heads}u + head) * ${c.context}u;
  var a = vec4<f32>(0.0);
  for (var p = 0u; p <= now.position + g.y; p++) { a += scores[o + p] * values[p * ${k4}u + v]; }
  y[g.y * ${q4}u + g.x] = a;
}`;
};

/** One dispatch: its size depends on how many tokens there are and where. */
interface Pass {
  pipeline: GPUComputePipeline;
  group: GPUBindGroup;
  size: (count: number, position: number) => [number, number];
}

/** Longest input at once. */
const CHUNK = 128;

export class GptGpu implements GptEngine {
  private passes: Pass[] = [];
  private buffers: GPUBuffer[] = [];
  private uniform!: GPUBuffer;
  private tokens!: GPUBuffer;
  private scores!: GPUBuffer;
  private readback!: GPUBuffer;

  private constructor(private device: GPUDevice, private c: GptConfig) {}

  /** null: this device has no WebGPU (or no secure connection, which it needs). */
  static async create(c: GptConfig, weights: GptWeights): Promise<GptGpu | null> {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return null;
    const need = Math.max(c.vocab * c.d, c.context * kvHeadsOf(c) * HEAD * 4, CHUNK * c.heads * c.context * 4);
    const limits = adapter.limits;
    const device = await adapter.requestDevice({
      requiredLimits: {
        maxStorageBufferBindingSize: Math.min(limits.maxStorageBufferBindingSize, Math.max(need, 134217728)),
        maxBufferSize: Math.min(limits.maxBufferSize, Math.max(need, 268435456)),
      },
    });
    const engine = new GptGpu(device, c);
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    await engine.build(weights);
    for (let i = 0; i < 2; i++) {
      const error = await device.popErrorScope();
      if (error) throw new Error(error.message);
    }
    return engine;
  }

  async read(tokens: number[], position: number): Promise<Float32Array> {
    for (let at = 0; at < tokens.length; at += CHUNK) {
      const part = tokens.slice(at, at + CHUNK);
      this.run(part, position + at, at + CHUNK >= tokens.length);
    }
    await this.readback.mapAsync(GPUMapMode.READ);
    const scores = new Float32Array(this.readback.getMappedRange().slice(0));
    this.readback.unmap();
    return scores;
  }

  dispose(): void {
    for (const b of this.buffers) b.destroy();
    this.device.destroy();
  }

  private run(tokens: number[], position: number, last: boolean): void {
    const { queue } = this.device;
    queue.writeBuffer(this.tokens, 0, Uint32Array.from(tokens));
    queue.writeBuffer(this.uniform, 0, Uint32Array.from([tokens.length, position]));
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    for (const p of this.passes) {
      const [x, y] = p.size(tokens.length, position);
      if (x === 0 || y === 0) continue; // a pass that has nothing to do for this many tokens
      pass.setPipeline(p.pipeline);
      pass.setBindGroup(0, p.group);
      pass.dispatchWorkgroups(x, y);
    }
    pass.end();
    if (last) encoder.copyBufferToBuffer(this.scores, 0, this.readback, 0, this.c.vocab * 4);
    queue.submit([encoder.finish()]);
  }

  private buffer(size: number, usage: number): GPUBuffer {
    const b = this.device.createBuffer({ size: Math.max(16, Math.ceil(size / 4) * 4), usage });
    this.buffers.push(b);
    return b;
  }

  private upload(data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>): GPUBuffer {
    const b = this.buffer(data.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    if (data.byteLength) this.device.queue.writeBuffer(b, 0, data);
    return b;
  }

  private async build(weights: GptWeights): Promise<void> {
    const { c, device } = this;
    const { STORAGE, COPY_SRC, COPY_DST, UNIFORM, MAP_READ } = GPUBufferUsage;
    const llama = isLlama(c);
    const qw = c.heads * HEAD;
    const kw = kvHeadsOf(c) * HEAD;
    const ffn = ffnOf(c);
    const floats = (n: number) => this.buffer(n * 4, STORAGE | COPY_SRC);
    this.uniform = this.buffer(16, UNIFORM | COPY_DST);
    this.tokens = this.buffer(CHUNK * 4, STORAGE | COPY_DST);
    this.readback = this.buffer(c.vocab * 4, MAP_READ | COPY_DST);
    this.scores = floats(c.vocab);

    const made = new Map<string, Promise<GPUComputePipeline>>();
    const pipeline = (code: string): Promise<GPUComputePipeline> => {
      let p = made.get(code);
      if (!p) {
        p = device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
        made.set(code, p);
      }
      return p;
    };
    const add = async (code: string, buffers: GPUBuffer[], size: Pass['size']): Promise<void> => {
      const p = await pipeline(code);
      const entries = buffers.map((buffer, binding) => ({ binding, resource: { buffer } }));
      this.passes.push({ pipeline: p, group: device.createBindGroup({ layout: p.getBindGroupLayout(0), entries }), size });
    };
    type Gpu = { words: GPUBuffer; scale: GPUBuffer; rows: number; cols: number };
    const multiply = (m: Gpu, x: GPUBuffer, y: GPUBuffer, o: Product = {}, r?: GPUBuffer) => {
      const rows = o.glu ? m.rows / 2 : m.rows;
      if (o.last) return add(matmulCode(c.bits, rows, m.cols, o), [this.uniform, m.words, m.scale, x, y, ...(r ? [r] : [])], () => [Math.ceil(rows / 64), 1]);
      // one token: the plain product; several: TILE tokens per thread (the other pass then has no work)
      const buffers = [this.uniform, m.words, m.scale, x, y, ...(r ? [r] : [])];
      return Promise.all([
        add(matmulCode(c.bits, rows, m.cols, o), buffers, (n) => [Math.ceil(rows / 64), n === 1 ? 1 : 0]),
        add(matmulTiledCode(c.bits, rows, m.cols, o), buffers, (n) => [Math.ceil(rows / 64), n === 1 ? 0 : Math.ceil(n / TILE)]),
      ]);
    };
    const matrix = (m: Matrix): Gpu => ({ rows: m.rows, cols: m.cols, words: this.upload(m.words), scale: this.upload(m.scale) });
    const norm = (n: Float32Array<ArrayBuffer>, x: GPUBuffer, y: GPUBuffer) => add(normCode(c.d, llama, epsOf(c)), [this.uniform, this.upload(n), x, y], (count) => [count, 1]);

    const embed = matrix(weights.embed);
    const state = floats(CHUNK * c.d);
    const between = floats(CHUNK * c.d);
    const normed = floats(CHUNK * c.d);
    const qkv = floats(CHUNK * qkvRows(c));
    const attention = floats(CHUNK * c.heads * c.context);
    const mixed = floats(CHUNK * qw);
    const wide = floats(CHUNK * ffn);
    const rope = llama ? this.upload(ropeTable(c)) : null;

    await add(embedCode(c), [this.uniform, embed.words, embed.scale, this.upload(llama ? new Float32Array(4) : weights.positions), this.tokens, state], (n) => [Math.ceil(c.d / 64), n]);
    for (const l of weights.layers) {
      const keys = floats(c.context * kw);
      const values = floats(c.context * kw);
      await norm(l.norm1, state, normed);
      await multiply(matrix(l.qkv), normed, qkv);
      if (rope) await add(ropeCode(c), [this.uniform, qkv, rope], (n) => [Math.ceil(((c.heads + kvHeadsOf(c)) * HEAD) / 2 / 64), n]);
      await add(keepCode(c), [this.uniform, qkv, keys, values], (n) => [Math.ceil(kw / 256), n]);
      await add(scoreCode(c), [this.uniform, qkv, keys, attention], (n, p) => [Math.ceil((p + n) / 64), n * c.heads]);
      await add(softmaxCode(c), [this.uniform, attention], (n) => [n * c.heads, 1]);
      await add(mixCode(c), [this.uniform, attention, values, mixed], (n) => [Math.ceil(qw / 256), n]);
      await multiply(matrix(l.proj), mixed, between, { residual: true }, state);
      await norm(l.norm2, between, normed);
      await multiply(matrix(l.up), normed, wide, llama ? { glu: true } : { gelu: true });
      await multiply(matrix(l.down), wide, state, { residual: true }, between);
    }
    await norm(weights.norm, state, normed);
    await multiply(embed, normed, this.scores, { last: true });
  }
}
