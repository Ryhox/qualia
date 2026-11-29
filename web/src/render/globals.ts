import { Color, Vector2, Vector3 } from 'three';

/**
 * Uniforms shared by every custom shader. Materials reference these objects
 * directly, so updating `.value` here updates all of them at once.
 */
export const G = {
  uTime: { value: 0 },
  uWind: { value: 1 },
  /** World-space direction TOWARD the light (sun by day, moon by night). */
  uLightDir: { value: new Vector3(0.4, 0.8, 0.45).normalize() },
  /** Multiplies lit colours (warm at dawn, cool at night). */
  uLitTint: { value: new Color(1, 1, 1) },
  /** Multiplies shaded colours. */
  uShadeTint: { value: new Color(1, 1, 1) },
  uInk: { value: new Color('#3a3a46') },
  uResolution: { value: new Vector2(1, 1) },
  uPixelRatio: { value: 1 },
  uHorizon: { value: new Color('#e9ecf3') },
};

export type GlobalUniforms = typeof G;
