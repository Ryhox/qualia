import {
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  LinearMipmapLinearFilter,
  Mesh,
  MeshDepthMaterial,
  MeshToonMaterial,
  PlaneGeometry,
  RGBADepthPacking,
} from 'three';
import { G } from '../render/globals';
import { createToonMaterial } from '../render/toonMaterial';
import { inkMaskBlending } from '../world/waterLook';
import { BOIL_FPS, BOIL_FRAMES, boundsOf, drawStrokes, SHEET, type Stroke } from './strokes';

/**
 * A drawing as something that can stand in the world: an upright card that
 * always turns to the camera (and to the sun in the shadow pass). All boil
 * frames sit in one 2x2 texture; the shader steps through them. Every copy of
 * a drawing shares texture, geometry and material.
 */
const CELL = 512;
const COLS = 2;
const MARGIN = 8;
/** Metres. */
const MIN_LINE = 0.034;

const CARD_VERT_PARS = /* glsl */ `
varying vec2 vCardUv;
`;

/** Picks the boil frame (needs a float qPhase). */
export const CARD_FRAME_GLSL = /* glsl */ `
  float qFrame = mod(floor(uTime * ${BOIL_FPS.toFixed(1)} + qPhase), ${BOIL_FRAMES.toFixed(1)});
  vec2 qCell = vec2(mod(qFrame, 2.0), 1.0 - floor(qFrame / 2.0));
  vCardUv = (qCell + uv) * 0.5;
`;

/** Turns the card round its vertical axis to the viewer and picks the boil frame (copies run out of step). */
const CARD_VERT = /* glsl */ `
{
  vec3 qRight = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]);
  qRight = normalize(qRight + vec3(1e-5, 0.0, 0.0));
  transformed = vec3(qRight.x * position.x, position.y, qRight.z * position.x);
  float qPhase = dot(floor(modelMatrix[3].xz * 4.0), vec2(1.37, 2.71));
  ${CARD_FRAME_GLSL}
}
`;

/** The texture is premultiplied sRGB (no dark fringes); undo both. */
const CARD_FRAG = /* glsl */ `
vec4 qCard = texture2D(tCard, vCardUv);
vec3 qC = qCard.rgb / max(qCard.a, 1e-3);
diffuseColor.rgb *= mix(pow((qC + 0.055) / 1.055, vec3(2.4)), qC / 12.92, step(qC, vec3(0.04045)));
diffuseColor.a = qCard.a * uOpacity;
diffuseColor.rgb = mix(diffuseColor.rgb, uStain, uStainAmt);
`;

/** Preview look: where it can stand, and where it cannot. */
const GHOST_OK = 0.6;
const GHOST_NO = 0.38;
const STAIN = new Color('#d9534f');
const DANGER = 0.62;

export interface DrawnSprite {
  /** Size in metres. */
  width: number;
  height: number;
  /** A copy to stand in the world. */
  create(): Mesh;
  /** Colour a copy red (about to be removed) or normal again. */
  setDanger(mesh: Mesh, on: boolean): void;
  /** The see-through preview copy (one per drawing). */
  ghost: Mesh;
  setGhost(ok: boolean): void;
  dispose(): void;
}

/** The whole texture cell (margin included) of a square part of the sheet, in sheet units. */
export function cardCell(x: number, y: number, side: number): { x: number; y: number; side: number } {
  const unit = side / (CELL - MARGIN * 2);
  return { x: x - MARGIN * unit, y: y - MARGIN * unit, side: CELL * unit };
}

/** Draws a square part of the sheet into a texture, once per boil frame. */
export function renderAtlas(strokes: Stroke[], x: number, y: number, side: number, res = CELL): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = res * COLS;
  const ctx = canvas.getContext('2d')!;
  const cell = document.createElement('canvas');
  cell.width = cell.height = res;
  const cc = cell.getContext('2d')!;
  const k = (res - MARGIN * 2) / side;
  for (let f = 0; f < BOIL_FRAMES; f++) {
    cc.setTransform(1, 0, 0, 1, 0, 0);
    cc.clearRect(0, 0, res, res);
    cc.setTransform(k, 0, 0, k, MARGIN - x * k, MARGIN - y * k);
    drawStrokes(cc, strokes, f);
    ctx.drawImage(cell, (f % COLS) * res, Math.floor(f / COLS) * res);
  }
  const tex = new CanvasTexture(canvas);
  tex.premultiplyAlpha = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}

export interface CardOptions {
  ghost?: boolean;
  stain?: number;
  /** Replaces the turning of a standing card. */
  vertexChunk?: string;
}

export function cardMaterial(texture: CanvasTexture, { ghost = false, stain = 0, vertexChunk = CARD_VERT }: CardOptions = {}): MeshToonMaterial {
  const m = createToonMaterial({
    lit: '#ffffff',
    shade: '#cdc6dc',
    side: DoubleSide,
    rim: 0,
    uniforms: {
      tCard: { value: texture },
      uOpacity: { value: ghost ? GHOST_OK : 1 },
      uStain: { value: STAIN },
      uStainAmt: { value: stain },
    },
    vertexPars: CARD_VERT_PARS,
    vertexChunk,
    fragPars: 'uniform sampler2D tCard;\nuniform float uOpacity, uStainAmt;\nuniform vec3 uStain;\nvarying vec2 vCardUv;',
    albedoChunk: CARD_FRAG,
  });
  m.alphaTest = ghost ? 0.05 : 0.3;
  m.transparent = true;
  m.depthWrite = !ghost;
  // no extra ink lines from the post pass: these are already drawn
  return inkMaskBlending(m);
}

function cardDepth(texture: CanvasTexture): MeshDepthMaterial {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { tCard: { value: texture }, uTime: G.uTime });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\n${CARD_VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${CARD_VERT}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tCard;\nvarying vec2 vCardUv;')
      .replace('#include <map_fragment>', 'diffuseColor.a = texture2D(tCard, vCardUv).a;');
  };
  m.customProgramCacheKey = () => 'card-depth';
  return m;
}

function cardGeometry(side: number, below: number): BufferGeometry {
  const geo = new PlaneGeometry(side, side);
  geo.translate(0, side / 2 - below, 0);
  // lit like the ground it stands on, whichever way it turns
  const normals = geo.getAttribute('normal');
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  return geo;
}

/**
 * `sheetSize`: how many metres the full drawing sheet is tall in the world.
 * `res`: pixels of one boil frame. Null for an empty drawing.
 */
export function createDrawnSprite(drawing: Stroke[], sheetSize: number, res = CELL): DrawnSprite | null {
  // thin lines get a little stronger so they still read from the usual camera distance
  const least = (MIN_LINE / sheetSize) * SHEET;
  const strokes = drawing.map((k) => (k.tool === 'line' ? { ...k, width: Math.max(k.width, Math.min(least, k.width * 1.7)) } : k));
  const box = boundsOf(strokes);
  if (!box) return null;
  // a square around the drawing, centred sideways, standing on its lowest line
  const side = Math.max(box.w, box.h);
  const texture = renderAtlas(strokes, box.x - (side - box.w) / 2, box.y - (side - box.h), side, res);
  const metre = sheetSize / SHEET;
  const perPixel = (side * metre) / (res - MARGIN * 2);
  const geo = cardGeometry(res * perPixel, MARGIN * perPixel);
  const material = cardMaterial(texture);
  const dangerMaterial = cardMaterial(texture, { stain: DANGER });
  const depth = cardDepth(texture);
  const ghostMaterial = cardMaterial(texture, { ghost: true });
  const ghostUniforms = ghostMaterial.userData.uniforms as Record<string, { value: number }>;

  const card = (m: MeshToonMaterial): Mesh => {
    const mesh = new Mesh(geo, m);
    mesh.frustumCulled = false; // the shader turns it
    return mesh;
  };
  const ghost = card(ghostMaterial);
  ghost.renderOrder = 8;
  return {
    width: box.w * metre,
    height: box.h * metre,
    ghost,
    create: () => {
      const mesh = card(material);
      mesh.customDepthMaterial = depth;
      mesh.castShadow = true;
      mesh.receiveShadow = false; // it turns to the sun in the shadow pass and would shade itself
      return mesh;
    },
    setDanger: (mesh, on) => {
      mesh.material = on ? dangerMaterial : material;
    },
    setGhost: (ok) => {
      ghostUniforms.uOpacity.value = ok ? GHOST_OK : GHOST_NO;
      ghostUniforms.uStainAmt.value = ok ? 0 : 0.75;
    },
    dispose: () => {
      geo.dispose();
      material.dispose();
      dangerMaterial.dispose();
      ghostMaterial.dispose();
      depth.dispose();
      texture.dispose();
    },
  };
}
