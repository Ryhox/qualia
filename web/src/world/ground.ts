import { MeshToonMaterial, Texture } from 'three';
import { createToonMaterial } from '../render/toonMaterial';
import { MEADOW_GLSL, meadowUniforms } from '../render/meadow';

/**
 * The meadow: the painted grass texture (Blender) + large light/dark patches,
 * lusher green along the water, a sandy bed under the streams, and the little
 * ink grass marks from the reference (fading with distance).
 */
export function createGroundMaterial(grass: Texture, ticks: Texture): MeshToonMaterial {
  return createToonMaterial({
    lit: '#ffffff',
    shade: '#d4d6e6',
    rim: 0,
    uniforms: {
      ...meadowUniforms(grass),
      tTicks: { value: ticks },
    },
    fragPars: /* glsl */ `
      uniform sampler2D tTicks;
      ${MEADOW_GLSL}
    `,
    albedoChunk: /* glsl */ `
      vec2 gp = vQWorld.xz;
      vec3 gc = qMeadow(gp, gp);
      float bank = smoothstep(0.42, 0.04, vQWorld.y);
      gc *= mix(vec3(1.0), uLushR, bank * 0.8);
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
