import {
  BufferGeometry,
  DoubleSide,
  Material,
  Mesh,
  MeshDepthMaterial,
  NoColorSpace,
  Object3D,
  RGBADepthPacking,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  LinearMipmapLinearFilter,
  RepeatWrapping,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createToonMaterial } from '../render/toonMaterial';
import { MATERIALS } from '../render/palette';

/**
 * Loads the hand-modelled Blender assets and swaps their materials for toon
 * materials by material name (see palette MATERIALS).
 */
export interface Textures {
  grass: Texture;
  ticks: Texture;
  leafAtlas: Texture;
  tufts: Texture;
}

export interface Models {
  trees: Map<string, Object3D>;
  stones: Map<string, Object3D>;
  /** daisy, tulip, poppy, bluebell, lavender, buttercup, cosmos */
  flowers: Map<string, Object3D>;
}

export async function loadTextures(base: string): Promise<Textures> {
  const tl = new TextureLoader();
  const load = async (file: string, srgb: boolean, repeat = true) => {
    const t = await tl.loadAsync(`${base}textures/${file}`);
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    t.anisotropy = 8;
    t.minFilter = LinearMipmapLinearFilter;
    if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
    return t;
  };
  const [grass, ticks, leafAtlas, tufts] = await Promise.all([
    load('grass_ground.png', true),
    load('ground_ticks.png', false),
    load('leaf_atlas.png', false, false),
    load('grass_tufts.png', false, false),
  ]);
  return { grass, ticks, leafAtlas, tufts };
}

const toonCache = new Map<string, Material>();

function toonFor(name: string, hasData: boolean, wind: number): Material {
  const key = `${name}|${hasData}|${wind}`;
  let m = toonCache.get(key);
  if (!m) {
    const pair = MATERIALS[name] ?? { lit: '#cccccc', shade: '#9a98aa' };
    m = createToonMaterial({ lit: pair.lit, shade: pair.shade, data: hasData, wind, side: DoubleSide });
    toonCache.set(key, m);
  }
  return m;
}

// ------------------------------------------------------------------ leaf cards
const LEAF_VERT_PARS = /* glsl */ `
attribute vec3 _center;
attribute vec2 _offset;
varying vec2 vLeafUv;
`;

/** Replaces project_vertex: billboard each card around its centre (view space). */
const LEAF_PROJECT = /* glsl */ `
vLeafUv = uv;
vec3 qCenter = _center;
{
  mat4 qM = modelMatrix;
  #ifdef USE_INSTANCING
  qM = modelMatrix * instanceMatrix;
  #endif
  float qW = 0.0;
  #ifdef Q_DATA
  qW = vQData.g;
  #endif
  if (uWindAmp > 0.0) {
    vec3 wp = (qM * vec4(qCenter, 1.0)).xyz;
    vec3 off = qWindOffset(qM[3].xyz, qW) + qWindOffset(wp * 2.5, qW) * 0.12;
    float s2 = dot(qM[0].xyz, qM[0].xyz);
    qCenter += (transpose(mat3(qM)) * off) / s2;
  }
}
float qScale = length(modelMatrix[0].xyz);
float qFl = sin(uTime * 2.1 + dot(qCenter, vec3(3.1, 1.7, 2.3))) * 0.07 * uWind;
vec2 qOff = mat2(cos(qFl), sin(qFl), -sin(qFl), cos(qFl)) * _offset * qScale;
vec4 mvPosition = modelViewMatrix * vec4(qCenter, 1.0);
mvPosition.xy += qOff;
gl_Position = projectionMatrix * mvPosition;
`;

/** Wind sway per kind of thing (metres of sway at full weight). */
const WIND = { leaves: 0.2, bark: 0.06, flower: 0.035, stone: 0 };

function createLeafMaterial(atlas: Texture, lit: string, shade: string): Material {
  const m = createToonMaterial({
    lit,
    shade,
    data: true,
    wind: WIND.leaves,
    side: DoubleSide,
    uniforms: { tAtlas: { value: atlas } },
    fragPars: /* glsl */ `
      uniform sampler2D tAtlas;
      varying vec2 vLeafUv;
    `,
    albedoChunk: /* glsl */ `
      vec4 qAt = texture2D(tAtlas, vLeafUv);
      if (qAt.a < 0.5) discard;
      diffuseColor.rgb *= mix(0.86, 1.0, qAt.r);
    `,
  });
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${LEAF_VERT_PARS}`)
      .replace('#include <project_vertex>', LEAF_PROJECT);
  };
  const baseKey = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => 'leaf-' + baseKey();
  return m;
}

/** Shadow caster for leaf cards: the same billboard, but facing the light. */
function createLeafDepthMaterial(atlas: Texture): MeshDepthMaterial {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, map: atlas, alphaTest: 0.5 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 _center;\nattribute vec2 _offset;`)
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = modelViewMatrix * vec4(_center, 1.0);
         mvPosition.xy += _offset * length(modelMatrix[0].xyz);
         gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  m.customProgramCacheKey = () => 'leaf-depth';
  return m;
}

// ------------------------------------------------------------------ models
function convert(root: Object3D, textures: Textures, windFor: (matName: string) => number): void {
  const leafMats = new Map<string, Material>();
  const leafDepth = createLeafDepthMaterial(textures.leafAtlas);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry as BufferGeometry;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const names = mats.map((mm) => mm.name);
    const hasData = !!geo.getAttribute('color');
    if (geo.getAttribute('_center')) {
      const name = names[0];
      let lm = leafMats.get(name);
      if (!lm) {
        const pair = MATERIALS[name] ?? MATERIALS.leaves;
        lm = createLeafMaterial(textures.leafAtlas, pair.lit, pair.shade);
        leafMats.set(name, lm);
      }
      mesh.material = lm;
      mesh.customDepthMaterial = leafDepth;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      return;
    }
    const conv = names.map((n) => toonFor(n, hasData, windFor(n)));
    mesh.material = Array.isArray(mesh.material) ? conv : conv[0];
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
}

export async function loadModels(base: string, textures: Textures): Promise<Models> {
  const loader = new GLTFLoader();
  const [treesG, rocksG, flowerG, flowersG] = await Promise.all([
    loader.loadAsync(`${base}models/trees.glb`),
    loader.loadAsync(`${base}models/rocks.glb`),
    loader.loadAsync(`${base}models/flower.glb`),
    loader.loadAsync(`${base}models/flowers.glb`),
  ]);
  const trees = new Map<string, Object3D>();
  for (const child of [...treesG.scene.children]) {
    convert(child, textures, (n) => (n.includes('bark') ? WIND.bark : WIND.leaves));
    trees.set(child.name, child);
  }
  const stones = new Map<string, Object3D>();
  for (const child of [...rocksG.scene.children]) {
    convert(child, textures, () => 0);
    stones.set(child.name, child);
  }
  const flowers = new Map<string, Object3D>();
  const daisy = flowerG.scene.children[0];
  convert(daisy, textures, () => WIND.flower);
  flowers.set('daisy', daisy);
  for (const child of [...flowersG.scene.children]) {
    convert(child, textures, () => WIND.flower);
    flowers.set(child.name.replace(/^flower_/, ''), child);
  }
  return { trees, stones, flowers };
}
