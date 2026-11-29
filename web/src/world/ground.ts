import { Color, MeshToonMaterial, Texture } from 'three';
import { createToonMaterial } from '../render/toonMaterial';
import { NOISE_GLSL } from '../render/glsl';
import { PALETTE } from '../render/palette';
import { WALL_RADIUS } from './terrainShape';

/**
 * The meadow: the painted grass texture (Blender) + large light/dark patches,
 * lusher green along the water, a worn band at the foot of the wall, and the
 * little ink grass marks from the reference (fading with distance).
 */
export function createGroundMaterial(grass: Texture, ticks: Texture): MeshToonMaterial {
  const g = new Color(PALETTE.grass);
  const ratio = (hex: string) => {
    const c = new Color(hex);
    return new Color(c.r / g.r, c.g / g.g, c.b / g.b);
  };
  return createToonMaterial({
    lit: '#ffffff',
    shade: '#d4d6e6',
    uniforms: {
      tGrass: { value: grass },
      tTicks: { value: ticks },
      uDarkR: { value: ratio(PALETTE.grassDark) },
      uLightR: { value: ratio(PALETTE.grassLight) },
      uLushR: { value: ratio(PALETTE.grassLush) },
      uWallR: { value: WALL_RADIUS },
    },
    fragPars: /* glsl */ `
      uniform sampler2D tGrass;
      uniform sampler2D tTicks;
      uniform vec3 uDarkR;
      uniform vec3 uLightR;
      uniform vec3 uLushR;
      uniform float uWallR;
      ${NOISE_GLSL}
    `,
    albedoChunk: /* glsl */ `
      vec2 gp = vQWorld.xz;
      vec3 gc = texture2D(tGrass, gp / 4.0).rgb;
      float dark = smoothstep(0.46, 0.54, qFbm(gp * 0.065 + 3.1));
      float light = smoothstep(0.575, 0.63, qFbm(gp * 0.11 + 9.7));
      gc *= mix(vec3(1.0), uDarkR, dark * 0.85);
      gc *= mix(vec3(1.0), uLightR, light * 0.7);
      float bank = smoothstep(0.42, 0.04, vQWorld.y);
      gc *= mix(vec3(1.0), uLushR, bank * 0.8);
      // the meadow gets a little drier and paler toward the rim
      float rr = length(gp);
      gc *= mix(vec3(1.0), vec3(1.02, 1.0, 0.94), smoothstep(19.0, 24.5, rr) * 0.6);
      // stream / pond bed under the water: sandy pebbles, darker with depth
      float bed = smoothstep(0.06, -0.06, vQWorld.y);
      vec3 bedC = mix(vec3(0.47, 0.43, 0.34), vec3(0.3, 0.29, 0.24), smoothstep(0.0, -0.5, vQWorld.y));
      bedC *= 0.85 + 0.3 * qNoise(gp * 5.0);
      gc = mix(gc, bedC, bed);
      diffuseColor.rgb = gc;
    `,
    postChunk: /* glsl */ `
      {
        vec4 tk = texture2D(tTicks, vQWorld.xz / 3.2);
        float fade = 1.0 - smoothstep(16.0, 46.0, length(vQWorld - cameraPosition));
        float a = tk.a * fade;
        outgoingLight *= mix(1.0, 1.07, tk.r * a * 0.7);
        outgoingLight *= mix(1.0, 0.9, tk.b * a * 0.7);
        outgoingLight = mix(outgoingLight, uInk * mix(vec3(1.0), uShadeTint, 0.6), tk.g * a * 0.85);
      }
    `,
  });
}
