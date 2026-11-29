import { Color, Texture } from 'three';
import { PALETTE } from './palette';
import { NOISE_GLSL } from './glsl';

/**
 * The meadow colour, shared by the top of the island and the grass that hangs
 * over its edge, so both are exactly the same grass.
 *   qMeadow(gp, tp): gp = world xz (large patches), tp = texture coordinates in metres
 */
export function meadowUniforms(grass: Texture): Record<string, { value: unknown }> {
  const g = new Color(PALETTE.grass);
  const ratio = (hex: string) => {
    const c = new Color(hex);
    return new Color(c.r / g.r, c.g / g.g, c.b / g.b);
  };
  return {
    tGrass: { value: grass },
    uDarkR: { value: ratio(PALETTE.grassDark) },
    uLightR: { value: ratio(PALETTE.grassLight) },
    uLushR: { value: ratio(PALETTE.grassLush) },
  };
}

export const MEADOW_GLSL = /* glsl */ `
${NOISE_GLSL}
uniform sampler2D tGrass;
uniform vec3 uDarkR;
uniform vec3 uLightR;
uniform vec3 uLushR;
vec3 qMeadow(vec2 gp, vec2 tp) {
  // two scales of the painted texture, toned down, so the tiling never shows
  vec3 tex = mix(texture2D(tGrass, tp / 4.3).rgb, texture2D(tGrass, tp / 11.7 + 0.37).rgb, 0.5);
  vec3 gc = mix(vec3(0.56, 0.62, 0.33), tex, 0.4);
  float dark = smoothstep(0.46, 0.54, qFbm(gp * 0.065 + 3.1));
  float light = smoothstep(0.575, 0.63, qFbm(gp * 0.11 + 9.7));
  gc *= mix(vec3(1.0), uDarkR, dark * 0.85);
  gc *= mix(vec3(1.0), uLightR, light * 0.7);
  // a little drier and paler toward the rim
  gc *= mix(vec3(1.0), vec3(1.02, 1.0, 0.94), smoothstep(19.0, 24.5, length(gp)) * 0.6);
  return gc;
}
`;
