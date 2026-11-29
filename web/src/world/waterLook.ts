import { AddEquation, Color, Vector4, CustomBlending, Material, OneMinusSrcAlphaFactor, SrcAlphaFactor, ZeroFactor } from 'three';
import { G } from '../render/globals';
import { SKY_GLSL, SKY_UNIFORMS } from '../render/skyColors';
import { ISLAND_RADIUS } from './terrainShape';

/**
 * The look of the water, shared by the streams/pond and the waterfall curtain
 * so both are visibly the same water: the same colours, the same sky
 * reflection, the same flowing foam lines.
 */
/** The water surface ends exactly here; the waterfall curtain starts here. */
export const WATER_CUT = ISLAND_RADIUS - 0.03;

/**
 * Normal alpha blending for colour, but the target's alpha is multiplied by
 * (1 - opacity): the post pass reads it as "how much is NOT covered by water"
 * and fades the ink lines (drawn from the depth of what lies behind) under it.
 */
export function inkMaskBlending<T extends Material>(m: T): T {
  m.blending = CustomBlending;
  m.blendEquation = AddEquation;
  m.blendSrc = SrcAlphaFactor;
  m.blendDst = OneMinusSrcAlphaFactor;
  m.blendEquationAlpha = AddEquation;
  m.blendSrcAlpha = ZeroFactor;
  m.blendDstAlpha = OneMinusSrcAlphaFactor;
  return m;
}

export function waterLookUniforms(skyWeights: Vector4): Record<string, { value: unknown }> {
  return {
    ...SKY_UNIFORMS,
    uSkyW: { value: skyWeights },
    uTime: G.uTime,
    uLightDir: G.uLightDir,
    uLitTint: G.uLitTint,
    uShadeTint: G.uShadeTint,
    uInk: G.uInk,
    uHaze: G.uHorizon,
    uShallow: { value: new Color('#9fc9cf') },
    uDeep: { value: new Color('#4f8ea3') },
    uFoam: { value: new Color('#fbfaf5') },
  };
}

export const WATER_LOOK_GLSL = /* glsl */ `
uniform vec4 uSkyW;
${SKY_GLSL}
uniform float uTime;
uniform vec3 uLightDir, uLitTint, uShadeTint, uInk, uHaze, uShallow, uDeep, uFoam;
const float PI = 3.141592653589793;
vec3 qSky(vec3 d) {
  return qSkyGrad(d, uSkyW);
}
/** Body colour + sky reflection + glint. Returns rgb and the fresnel term in a. */
vec4 qWaterSurface(vec3 n, vec3 wpos, float depth) {
  vec3 V = normalize(cameraPosition - wpos);
  float ndv = max(dot(n, V), 0.0);
  float fres = 0.03 + 0.97 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, n);
  R.y = abs(R.y);
  float absorb = 1.0 - exp(-depth * 3.2);
  vec3 body = mix(uShallow, uDeep, absorb) * uLitTint;
  vec3 col = mix(body, qSky(R), clamp(fres * 0.9, 0.0, 1.0));
  float spec = pow(max(dot(R, normalize(uLightDir)), 0.0), 220.0);
  col += smoothstep(0.25, 0.6, spec) * uLitTint * 0.9;
  return vec4(col, fres);
}
/** The white lines that run with fast water (p = world xz, flow = flow vector). */
float qRapid(vec2 p, vec2 flow) {
  float speed = length(flow);
  return smoothstep(0.55, 0.95, speed) * smoothstep(0.55, 0.75, qNoise(p * 2.2 - flow * uTime * 3.0));
}
/** Opacity of the water for a given depth, fresnel and foam. */
float qWaterAlpha(float depth, float fres, float foam) {
  float absorb = 1.0 - exp(-depth * 3.2);
  return clamp(0.28 + absorb * 0.62 + fres * 0.35 + foam, 0.0, 0.96);
}
`;
