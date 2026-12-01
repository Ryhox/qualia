import { HEAD, type GptConfig, type GptEngine, type GptWeights, type Matrix } from './gpt';

// the numbers behind these are fixed by the standard, but TypeScript's DOM types leave them out
declare const GPUBufferUsage: Record<'STORAGE' | 'COPY_SRC' | 'COPY_DST' | 'UNIFORM' | 'MAP_READ', number>;
declare const GPUMapMode: { READ: number };

/**
 * The model on the graphics card (WebGPU), written for this one architecture.
 * Weights stay small integers; everything else is 32-bit floats. Keys and
 * values of earlier tokens are kept, so each new token costs only itself.
 */
const HEADER = /* wgsl */ `
struct Step { count: u32, position: u32, }
@group(0) @binding(0) var<uniform> now: Step;
`;

/** Reads a row of small integers times a vector: `acc`. Expects w, x, o (first word of the row), v (first vec4 of the vector). */
function dotLoop(bits: 4 | 8, cols: number): string {
  if (bits === 8) {
    return /* wgsl */ `
  var acc = 0.0;
  for (var k = 0u; k < ${cols / 4}u; k += 4u) {
    acc += dot(unpack4x8snorm(w[o + k]), x[v + k]) + dot(unpack4x8snorm(w[o + k + 1u]), x[v + k + 1u])
         + dot(unpack4x8snorm(w[o + k + 2u]), x[v + k + 2u]) + dot(unpack4x8snorm(w[o + k + 3u]), x[v + k + 3u]);
  }`;
  }
  return /* wgsl */ `
  var acc = 0.0;
  for (var k = 0u; k < ${cols / 8}u; k += 2u) {
    let a = w[o + k];
    let b = w[o + k + 1u];
    acc += dot(unpack4x8unorm(a & 0x0f0f0f0fu) * 255.0 - 8.0, x[v + 2u * k]) + dot(unpack4x8unorm((a >> 4u) & 0x0f0f0f0fu) * 255.0 - 8.0, x[v + 2u * k + 1u])
         + dot(unpack4x8unorm(b & 0x0f0f0f0fu) * 255.0 - 8.0, x[v + 2u * k + 2u]) + dot(unpack4x8unorm((b >> 4u) & 0x0f0f0f0fu) * 255.0 - 8.0, x[v + 2u * k + 3u]);
  }`;
}

/** What to do with the product: `last`: only the newest token. */
interface Product {
  gelu?: boolean;
  residual?: boolean;
  last?: boolean;
}

function matmulCode(bits: 4 | 8, rows: number, cols: number, o: Product): string {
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
  let o = row * ${(cols * bits) / 32}u;
  let v = t * ${cols / 4}u;
  ${dotLoop(bits, cols)}
  var out = acc * s[row].x + s[row].y;
  ${o.gelu ? 'out *= 0.5 * (1.0 + tanh(clamp(0.79788456 * (out + 0.044715 * out * out * out), -20.0, 20.0)));' : ''}
  ${o.residual ? `out += r[t * ${rows}u + row];` : ''}
  y[${o.last ? 'row' : `t * ${rows}u + row`}] = out;
}`;
}

const normCode = (d: number) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> n: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> x: array<f32>;
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@compute @workgroup_size(1)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  _ = now.count;
  let o = g.x * ${d}u;
  var mean = 0.0;
  for (var i = 0u; i < ${d}u; i++) { mean += x[o + i]; }
  mean /= ${d}.0;
  var variance = 0.0;
  for (var i = 0u; i < ${d}u; i++) { let a = x[o + i] - mean; variance += a * a; }
  let k = 1.0 / sqrt(variance / ${d}.0 + 1e-5);
  for (var i = 0u; i < ${d}u; i++) { y[o + i] = (x[o + i] - mean) * k * n[i].x + n[i].y; }
}`;

const embedCode = (c: GptConfig) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> w: array<u32>;
@group(0) @binding(2) var<storage, read> s: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read> positions: array<f32>;
@group(0) @binding(4) var<storage, read> tokens: array<u32>;
@group(0) @binding(5) var<storage, read_write> y: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  let i = g.x;
  if (i >= ${c.d}u) { return; }
  let token = tokens[g.y];
  ${
    c.bits === 8
      ? `let a = unpack4x8snorm(w[token * ${c.d / 4}u + i / 4u])[i % 4u];`
      : `let q = w[token * ${c.d / 8}u + i / 8u];
  let a = f32((q >> (8u * (i % 4u) + select(0u, 4u, i % 8u > 3u))) & 15u) - 8.0;`
  }
  y[g.y * ${c.d}u + i] = a * s[token].x + positions[(now.position + g.y) * ${c.d}u + i];
}`;

/** Keeps the keys and values of the new tokens. */
const keepCode = (d: number) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> qkv: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> keys: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> values: array<vec4<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= ${d / 4}u) { return; }
  let place = (now.position + g.y) * ${d / 4}u + g.x;
  let source = g.y * ${(3 * d) / 4}u + g.x;
  keys[place] = qkv[source + ${d / 4}u];
  values[place] = qkv[source + ${d / 2}u];
}`;

const scoreCode = (c: GptConfig) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> qkv: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> keys: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> scores: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  let p = g.x;
  let t = g.y / ${c.heads}u;
  let h = (g.y % ${c.heads}u) * ${HEAD / 4}u;
  if (p > now.position + t) { return; }
  var a = 0.0;
  for (var i = 0u; i < ${HEAD / 4}u; i++) { a += dot(qkv[t * ${(3 * c.d) / 4}u + h + i], keys[p * ${c.d / 4}u + h + i]); }
  scores[g.y * ${c.context}u + p] = a * ${1 / Math.sqrt(HEAD)};
}`;

const softmaxCode = (c: GptConfig) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read_write> scores: array<f32>;
@compute @workgroup_size(4)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  let t = g.x / ${c.heads}u;
  if (t >= now.count) { return; }
  let n = now.position + t + 1u;
  let o = g.x * ${c.context}u;
  var top = scores[o];
  for (var p = 1u; p < n; p++) { top = max(top, scores[o + p]); }
  var sum = 0.0;
  for (var p = 0u; p < n; p++) { let e = exp(scores[o + p] - top); scores[o + p] = e; sum += e; }
  for (var p = 0u; p < n; p++) { scores[o + p] /= sum; }
}`;

const mixCode = (c: GptConfig) => /* wgsl */ `${HEADER}
@group(0) @binding(1) var<storage, read> scores: array<f32>;
@group(0) @binding(2) var<storage, read> values: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> y: array<vec4<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= ${c.d / 4}u) { return; }
  let o = (g.y * ${c.heads}u + g.x / ${HEAD / 4}u) * ${c.context}u;
  var a = vec4<f32>(0.0);
  for (var p = 0u; p <= now.position + g.y; p++) { a += scores[o + p] * values[p * ${c.d / 4}u + g.x]; }
  y[g.y * ${c.d / 4}u + g.x] = a;
}`;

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
    const device = await adapter.requestDevice();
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
      pass.setPipeline(p.pipeline);
      pass.setBindGroup(0, p.group);
      pass.dispatchWorkgroups(x, y);
    }
    pass.end();
    if (last) encoder.copyBufferToBuffer(this.scores, 0, this.readback, 0, this.c.vocab * 4);
    queue.submit([encoder.finish()]);
  }

  private buffer(size: number, usage: number): GPUBuffer {
    const b = this.device.createBuffer({ size, usage });
    this.buffers.push(b);
    return b;
  }

  private upload(data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>): GPUBuffer {
    const b = this.buffer(data.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.device.queue.writeBuffer(b, 0, data);
    return b;
  }

  private async build(weights: GptWeights): Promise<void> {
    const { c, device } = this;
    const { STORAGE, COPY_SRC, COPY_DST, UNIFORM, MAP_READ } = GPUBufferUsage;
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
    const multiply = (m: { words: GPUBuffer; scale: GPUBuffer; rows: number; cols: number }, x: GPUBuffer, y: GPUBuffer, o: Product = {}, r?: GPUBuffer) =>
      add(matmulCode(c.bits, m.rows, m.cols, o), [this.uniform, m.words, m.scale, x, y, ...(r ? [r] : [])], (n) => [Math.ceil(m.rows / 64), o.last ? 1 : n]);
    const matrix = (m: Matrix) => ({ rows: m.rows, cols: m.cols, words: this.upload(m.words), scale: this.upload(m.scale) });
    const norm = (n: Float32Array<ArrayBuffer>, x: GPUBuffer, y: GPUBuffer) => add(normCode(c.d), [this.uniform, this.upload(n), x, y], (count) => [count, 1]);

    const embed = matrix(weights.embed);
    const state = floats(CHUNK * c.d);
    const between = floats(CHUNK * c.d);
    const normed = floats(CHUNK * c.d);
    const qkv = floats(CHUNK * 3 * c.d);
    const attention = floats(CHUNK * c.heads * c.context);
    const mixed = floats(CHUNK * c.d);
    const wide = floats(CHUNK * 4 * c.d);

    await add(embedCode(c), [this.uniform, embed.words, embed.scale, this.upload(weights.positions), this.tokens, state], (n) => [Math.ceil(c.d / 64), n]);
    for (const l of weights.layers) {
      const keys = floats(c.context * c.d);
      const values = floats(c.context * c.d);
      await norm(l.norm1, state, normed);
      await multiply(matrix(l.qkv), normed, qkv);
      await add(keepCode(c.d), [this.uniform, qkv, keys, values], (n) => [Math.ceil(c.d / 256), n]);
      await add(scoreCode(c), [this.uniform, qkv, keys, attention], (n, p) => [Math.ceil((p + n) / 64), n * c.heads]);
      await add(softmaxCode(c), [this.uniform, attention], (n) => [Math.ceil((n * c.heads) / 4), 1]);
      await add(mixCode(c), [this.uniform, attention, values, mixed], (n) => [Math.ceil(c.d / 256), n]);
      await multiply(matrix(l.proj), mixed, between, { residual: true }, state);
      await norm(l.norm2, between, normed);
      await multiply(matrix(l.up), normed, wide, { gelu: true });
      await multiply(matrix(l.down), wide, state, { residual: true }, between);
    }
    await norm(weights.norm, state, normed);
    await multiply(embed, normed, this.scores, { last: true });
  }
}
