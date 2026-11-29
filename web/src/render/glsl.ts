/** Small GLSL helpers shared by several shaders. */
export const NOISE_GLSL = /* glsl */ `
#ifndef Q_NOISE
#define Q_NOISE
float qHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float qNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = qHash(i);
  float b = qHash(i + vec2(1.0, 0.0));
  float c = qHash(i + vec2(0.0, 1.0));
  float d = qHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float qFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * qNoise(p);
    p = p * 2.03 + 17.1;
    a *= 0.5;
  }
  return s;
}
#endif
`;
