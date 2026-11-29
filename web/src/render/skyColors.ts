import { Color } from 'three';

/**
 * The colours of the sky for each part of the day — morning, day, evening,
 * night — shared by the sky dome, the water's reflection and the haze below
 * the island, so all of them always agree.
 */
const PHASES = {
  zenith: ['#5e8fe0', '#1767d4', '#4957b6', '#0c1642'],
  horizon: ['#ffd4b5', '#93d9f6', '#ffaf8a', '#1e3e94'],
  /** Below the horizon: the sea of clouds the island floats over. */
  below: ['#e9cad3', '#a9d6f1', '#d9a7bc', '#18306e'],
  cloudLit: ['#fff3e7', '#ffffff', '#ffeadf', '#6f97e6'],
  cloudShade: ['#e2aebb', '#8fc0ea', '#d896ab', '#2b4c9e'],
};

const colors = (hex: string[]) => hex.map((h) => new Color(h));

export const SKY_UNIFORMS = {
  uSkyZen: { value: colors(PHASES.zenith) },
  uSkyHor: { value: colors(PHASES.horizon) },
  uSkyBel: { value: colors(PHASES.below) },
  uCloudLit: { value: colors(PHASES.cloudLit) },
  uCloudShade: { value: colors(PHASES.cloudShade) },
};

/** The colour below the horizon for the given phase weights (for the haze). */
export function belowColor(w: { x: number; y: number; z: number; w: number }, out: Color): Color {
  const b = SKY_UNIFORMS.uSkyBel.value;
  return out.setRGB(
    b[0].r * w.x + b[1].r * w.y + b[2].r * w.z + b[3].r * w.w,
    b[0].g * w.x + b[1].g * w.y + b[2].g * w.z + b[3].g * w.w,
    b[0].b * w.x + b[1].b * w.y + b[2].b * w.z + b[3].b * w.w,
  );
}

/** Needs `uniform vec4` weights passed in (morning, day, evening, night). */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSkyZen[4];
uniform vec3 uSkyHor[4];
uniform vec3 uSkyBel[4];
uniform vec3 uCloudLit[4];
uniform vec3 uCloudShade[4];
#define Q_PHASE(arr, w) (arr[0] * w.x + arr[1] * w.y + arr[2] * w.z + arr[3] * w.w)
/** The bare sky gradient: zenith -> bright horizon -> the cloud sea below. */
vec3 qSkyGrad(vec3 d, vec4 w) {
  vec3 z = Q_PHASE(uSkyZen, w);
  vec3 h = Q_PHASE(uSkyHor, w);
  vec3 b = Q_PHASE(uSkyBel, w);
  if (d.y >= 0.0) return mix(h, z, pow(smoothstep(0.0, 0.85, d.y), 0.62));
  return mix(h, b, smoothstep(0.0, 0.22, -d.y));
}
`;
