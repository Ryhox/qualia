import { Color, FrontSide, MeshToonMaterial, Side, Texture } from 'three';
import { G } from './globals';
import { shadeMul } from './palette';
import { NOISE_GLSL } from './glsl';

/**
 * Cel shading built on MeshToonMaterial (keeps three's shadows, fog,
 * instancing, skinning). The light accumulation is replaced so that:
 *   final = mix(albedo * shadeMul * shadeTint, albedo * litTint, band * shadow * ao)
 * i.e. shadows are a tinted version of the colour (lavender, never black),
 * with 2-3 hard but anti-aliased steps.
 */
export interface ToonOptions {
  lit: string;
  shade: string;
  /** Vertex attribute `color` carries data: r = ambient occlusion, g = wind weight. */
  data?: boolean;
  /** Vertex attribute `color` is the albedo (multiplies `lit`). */
  vertexAlbedo?: boolean;
  /** Wind sway amount (0 = static). */
  wind?: number;
  map?: Texture | null;
  side?: Side;
  /** Extra GLSL defines. */
  defines?: Record<string, string>;
  /** Extra uniforms (for custom chunks). */
  uniforms?: Record<string, { value: unknown }>;
  /** Custom GLSL that replaces `#include <map_fragment>` (must set diffuseColor.rgb). */
  albedoChunk?: string;
  /** Extra GLSL in the fragment pars section. */
  fragPars?: string;
  /** GLSL applied after lighting, may modify `outgoingLight` (e.g. ink overlays). */
  postChunk?: string;
  /** Extra GLSL in the vertex pars section. */
  vertexPars?: string;
  /** GLSL run right after `transformed` is set (may rewrite it), before wind. */
  vertexChunk?: string;
  /**
   * How strongly the post pass draws ink lines on this surface (written to the
   * target's alpha; 1 = full). Fine things like grass blades use less.
   */
  inkAlpha?: number;
  /** Strength of the back-light rim on silhouettes (default 0.3; 0 for ground-like surfaces). */
  rim?: number;
}

const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform float uWindAmp;
uniform float uWindH;
varying vec3 vQWorld;
#ifdef Q_DATA
attribute vec4 color;
varying vec4 vQData;
#endif
vec3 qWindOffset(vec3 p, float w) {
  float ph = dot(p.xz, vec2(0.21, 0.17));
  float s = sin(uTime * 1.05 + ph) * 0.55 + sin(uTime * 2.27 + ph * 1.7) * 0.22 + sin(uTime * 0.37 + ph * 0.3) * 0.45;
  vec2 dir = normalize(vec2(1.0, 0.35));
  float a = w * uWind * uWindAmp;
  return vec3(dir.x * s, -abs(s) * 0.12, dir.y * s) * a;
}
`;

const VERT_MAIN = /* glsl */ `
#ifdef Q_DATA
vQData = color;
float qWindW = color.g;
#else
float qWindW = clamp(position.y / uWindH, 0.0, 1.0);
#endif
{
  mat4 qModel = modelMatrix;
  #ifdef USE_INSTANCING
  qModel = modelMatrix * instanceMatrix;
  #endif
  if (uWindAmp > 0.0) {
    vec3 wp = (qModel * vec4(transformed, 1.0)).xyz;
    vec3 off = qWindOffset(qModel[3].xyz, qWindW) + qWindOffset(wp * 2.5, qWindW) * 0.12;
    float s2 = dot(qModel[0].xyz, qModel[0].xyz);
    transformed += (transpose(mat3(qModel)) * off) / s2;
  }
  vQWorld = (qModel * vec4(transformed, 1.0)).xyz;
}
`;

const FRAG_PARS = /* glsl */ `
uniform float uCloudShadow;
uniform float uRimAmt;
uniform vec3 uQLightDir;
${NOISE_GLSL}
uniform vec3 uShadeMul;
uniform vec3 uLitTint;
uniform vec3 uShadeTint;
uniform vec3 uInk;
uniform float uTime;
varying vec3 vQWorld;
#ifdef Q_DATA
varying vec4 vQData;
#endif
`;

const TOON_PARS = /* glsl */ `
varying vec3 vViewPosition;
struct ToonMaterial { vec3 diffuseColor; };
float qLight = 0.0;
float qBand(float ndl) {
  float w = max(fwidth(ndl) * 1.2, 0.012);
  float lit = smoothstep(0.06 - w, 0.06 + w, ndl);
  float mid = smoothstep(-0.3 - w, -0.3 + w, ndl);
  return mid * 0.45 + lit * 0.55;
}
void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
  float sh = smoothstep(0.25, 0.75, directLight.color.g);
  qLight = max(qLight, qBand(dot(geometryNormal, directLight.direction)) * sh);
}
void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {}
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;

const FRAG_FINAL = /* glsl */ `
{
  float qL = qLight;
  #ifdef Q_DATA
  qL *= smoothstep(0.12, 0.72, vQData.r);
  #endif
  // drifting cloud shadows: big painted blobs with crisp soft edges sliding over
  // the island (only on surfaces facing up; strength set by the day cycle)
  vec3 qWN = (vec4(normal, 0.0) * viewMatrix).xyz;
  vec2 qcp = vQWorld.xz * 0.06 + vec2(uTime * 0.035, uTime * 0.014);
  float qcn = qNoise(qcp) * 0.62 + qNoise(qcp * 2.3 + 5.0) * 0.38;
  float qCloud = smoothstep(0.585, 0.615, qcn) * uCloudShadow * smoothstep(0.1, 0.5, qWN.y);
  qL *= 1.0 - qCloud;
  vec3 qBase = diffuseColor.rgb;
  outgoingLight = mix(qBase * uShadeMul * uShadeTint, qBase * uLitTint, qL);
  // back-light rim: silhouettes catch a thin bright edge, strongest against the light
  #ifdef Q_RIM
  vec3 qLv = normalize((viewMatrix * vec4(uQLightDir, 0.0)).xyz);
  float qFres = 1.0 - max(dot(normal, geometryViewDir), 0.0);
  float qBack = smoothstep(0.2, -0.6, dot(qLv, geometryViewDir));
  float qRimK = smoothstep(0.6, 0.68, qFres) * (0.3 + 0.7 * qBack) * (1.0 - qCloud);
  outgoingLight += qBase * uLitTint * qRimK * uRimAmt;
  #endif
}
`;

export function createToonMaterial(o: ToonOptions): MeshToonMaterial {
  const m = new MeshToonMaterial({
    color: new Color(o.lit),
    vertexColors: !!o.vertexAlbedo,
    map: o.map ?? null,
    side: o.side ?? FrontSide,
  });
  const defines: Record<string, string> = { ...(o.defines ?? {}) };
  if (o.data) defines.Q_DATA = '';
  const rim = o.rim ?? 0.3;
  if (rim > 0) defines.Q_RIM = '';
  m.defines = defines;
  const uniforms: Record<string, { value: unknown }> = {
    uShadeMul: { value: shadeMul(o.lit, o.shade) },
    uWindAmp: { value: o.wind ?? 0 },
    uWindH: { value: 3 },
    uTime: G.uTime,
    uWind: G.uWind,
    uLitTint: G.uLitTint,
    uShadeTint: G.uShadeTint,
    uInk: G.uInk,
    uCloudShadow: G.uCloudShadow,
    uRimAmt: { value: rim },
    uQLightDir: G.uLightDir,
    ...(o.uniforms ?? {}),
  };
  m.userData.uniforms = uniforms;
  const key = 'qtoon';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let vs = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}\n${o.vertexPars ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertexChunk ?? ''}\n${VERT_MAIN}`);
    shader.vertexShader = vs;
    let fs = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}\n${o.fragPars ?? ''}`)
      .replace('#include <lights_toon_pars_fragment>', TOON_PARS)
      .replace(
        '#include <opaque_fragment>',
        `${FRAG_FINAL}\n${o.postChunk ?? ''}\n#include <opaque_fragment>\n${o.inkAlpha !== undefined ? `gl_FragColor.a = ${o.inkAlpha.toFixed(3)};` : ''}`,
      );
    if (o.albedoChunk) fs = fs.replace('#include <map_fragment>', o.albedoChunk);
    shader.fragmentShader = fs;
  };
  m.customProgramCacheKey = () =>
    key + JSON.stringify(defines) + (o.albedoChunk ?? '') + (o.fragPars ?? '') + (o.postChunk ?? '') + (o.vertexChunk ?? '') +
    (o.vertexPars ?? '') + String(o.inkAlpha);
  return m;
}
