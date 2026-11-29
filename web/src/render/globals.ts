import { Color, Vector3 } from 'three';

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
  uHorizon: { value: new Color('#e9ecf3') },
  /** Where the sun / moon are drawn in the sky (for drawing them and the light shafts). */
  uSunDir: { value: new Vector3(0.3, 0.8, 0.4).normalize() },
  uMoonDir: { value: new Vector3(-0.3, -0.8, -0.4).normalize() },
  /** How high the sun is in its daily arc: 1 noon, 0 sunrise/sunset, -1 midnight. */
  uSunUp: { value: 1 },
  /** 0..1 visibility of the sun and of the moon. */
  uSunVis: { value: 1 },
  uMoonVis: { value: 0 },
  /** How far the sky's clouds have drifted (radians) and how much they have changed shape. */
  uCloudDrift: { value: 0 },
  uCloudMorph: { value: 0 },
  /** Strength of the drifting cloud shadows on the ground (day only). */
  uCloudShadow: { value: 0.55 },
};

