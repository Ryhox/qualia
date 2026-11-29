import { BackSide, Mesh, ShaderMaterial, SphereGeometry, Vector4 } from 'three';
import { G } from '../render/globals';
import { SKY_GLSL, SKY_UNIFORMS } from '../render/skyColors';
import { NOISE_GLSL } from '../render/glsl';

/**
 * The skybox, painted like an anime background — all in one shader, no
 * images and no cloud objects:
 *  - a clear gradient (deep blue up high, bright at the horizon) that follows
 *    the time of day, with a few faint wisps;
 *  - painted clouds (noise-based, like an anime background): white tops,
 *    soft cerulean undersides, glowing thin edges, brush-like fringes;
 *    scattered around the horizon and as a dense sea far below the island
 *    (the camera looks down, so that is where you see them);
 *  - the sun (a soft white disc with a glow), a warm glow along the horizon at
 *    sunrise and sunset, the moon (round, softly cratered, with a wide glow)
 *    and stars that are plain dots slowly growing and shrinking.
 * Anti-aliasing uses the pixel size from the camera (uPix), not derivatives,
 * so nothing breaks inside the shader's branches.
 */

export class Sky {
  readonly mesh: Mesh;
  /** Blend weights: morning, day, evening, night. */
  readonly weights = new Vector4(0, 1, 0, 0);
  private material: ShaderMaterial;

  constructor() {
    this.material = new ShaderMaterial({
      uniforms: {
        ...SKY_UNIFORMS,
        uWeights: { value: this.weights },
        uSunDir: G.uSunDir,
        uMoonDir: G.uMoonDir,
        uSunVis: G.uSunVis,
        uSunUp: G.uSunUp,
        uCloudDrift: G.uCloudDrift,
        uCloudMorph: G.uCloudMorph,
        uMoonVis: G.uMoonVis,
        uTime: G.uTime,
        uPix: { value: 0.001 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;   // always on the far plane
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec4 uWeights;
        uniform vec3 uSunDir, uMoonDir;
        uniform float uSunVis, uMoonVis, uSunUp, uTime, uPix, uCloudDrift, uCloudMorph;
        varying vec3 vDir;
        const float PI = 3.141592653589793;
        ${SKY_GLSL}

        ${NOISE_GLSL}
        /** 1 inside (s < 0), 0 outside, anti-aliased over px. */
        float fill(float s, float px) { return smoothstep(px, -px, s); }

        // ------------------------------------------------------------ clouds
        // Painted cumulus from noise: a domain-warped 3D fbm laid around the
        // sky (seamless all the way round), coverage depending on height —
        // scattered clouds near the horizon, a dense sea of clouds far below
        // the island. Shading compares the density toward the light with the
        // density here: tops facing the light are white, undersides a soft
        // cerulean; thin sunny edges glow; brush-like noise on the edges and
        // in the paint.
        float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float n3(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }
        float fbm3(vec3 p, int oct) {
          float s = 0.0, a = 0.5;
          for (int i = 0; i < 6; i++) {
            if (i >= oct) break;
            s += a * n3(p);
            p = p * 2.03 + vec3(1.7, 9.2, 3.4);
            a *= 0.5;
          }
          return s;
        }

        vec3 paintClouds(vec3 d, vec3 c, vec3 lit, vec3 shade, vec3 below) {
          float el = asin(clamp(d.y, -1.0, 1.0));
          float e = el * 180.0 / PI;
          if (e > 38.0) return c;
          float az = atan(d.z, d.x) + uCloudDrift;            // the clouds drift around the world (on game time)
          vec3 P = vec3(cos(az) * 3.4, sin(az) * 3.4, el * 10.0);
          // the warp slowly evolves, so the clouds also change shape as they drift
          vec3 morph = vec3(0.0, 0.0, uCloudMorph);
          vec3 warp = vec3(fbm3(P * 0.7 + 3.1 + morph, 3), fbm3(P * 0.7 + 7.7 - morph, 3), fbm3(P * 0.7 + 1.3 + morph, 2)) - 0.5;
          vec3 Q = P + warp * vec3(1.0, 1.0, 0.6);
          float dens = fbm3(Q, 5);
          // how cloudy it is at this height: a few up high, cumulus around the horizon, a sea far below
          float bias = mix(-0.13, 0.0, smoothstep(10.0, -6.0, e)) + 0.16 * smoothstep(-14.0, -26.0, e);
          float brush = (fbm3(Q * 3.7 + 11.0, 2) - 0.5) * 0.06;
          float cover = dens + bias + brush - 0.5;
          float a = smoothstep(0.0, 0.05, cover);
          if (a <= 0.0) return c;
          // light comes from above (and a little from the sun's side)
          vec3 tangent = vec3(-sin(az), cos(az), 0.0);
          float side = dot(normalize(vec2(cos(az), sin(az)).yx * vec2(-1.0, 1.0)), normalize(uSunDir.xz + 1e-4));
          vec3 toLight = vec3(0.0, 0.0, 0.42) + tangent * 0.16 * side;
          float densL = fbm3(Q + toLight, 4);
          float litK = clamp(0.55 + (dens - densL) * 3.2, 0.0, 1.0);
          vec3 col = mix(shade, lit, smoothstep(0.2, 0.8, litK));
          // thin edges facing the light glow
          float rim = (1.0 - smoothstep(0.0, 0.1, cover)) * smoothstep(0.45, 0.85, litK);
          col = mix(col, mix(lit, vec3(1.0), 0.5), rim * 0.7);
          // a little painterly texture in the strokes
          col *= 0.965 + 0.07 * fbm3(Q * 6.5 + 5.0, 2);
          // the deep sea of clouds sinks into the haze below
          col = mix(col, below, smoothstep(-24.0, -42.0, e));
          return mix(c, col, a);
        }

        // ------------------------------------------------------------ sun, glow, moon, stars
        /** 1 around sunrise and sunset, 0 by day and at night. */
        float sunLow() {
          return (1.0 - smoothstep(0.05, 0.45, uSunUp)) * smoothstep(-0.25, 0.0, uSunUp);
        }

        vec3 paintHorizonGlow(vec3 d, vec3 c) {
          vec3 s = normalize(uSunDir);
          float low = sunLow();
          if (low < 0.001) return c;
          float around = pow(max(0.0, dot(normalize(d.xz), normalize(s.xz)) * 0.5 + 0.5), 4.0);
          float band = exp(-abs(d.y - s.y) / 0.09);   // a warm band at the sun's height
          vec3 glow = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.5, 0.36), around);
          return mix(c, glow, clamp(band * (0.25 + 0.6 * around) * low, 0.0, 0.75));
        }

        vec3 paintSun(vec3 d, vec3 c) {
          vec3 s = normalize(uSunDir);
          float r = length(d - s);
          float low = sunLow();
          vec3 warm = mix(vec3(1.0, 0.98, 0.9), vec3(1.0, 0.7, 0.45), low);
          float halo = exp(-r * r / 0.04) * 0.3 + exp(-r / 0.04) * 0.5;
          c = mix(c, warm, clamp(halo, 0.0, 0.8) * uSunVis);
          return mix(c, mix(vec3(1.0), warm, 0.35), fill(r - 0.036, uPix) * uSunVis);
        }

        vec3 paintMoon(vec3 d, vec3 c) {
          vec3 m = normalize(uMoonDir);
          float r = length(d - m);
          // a wide, soft glow that lights up the night sky around it
          c += vec3(0.05, 0.13, 0.3) * exp(-r * r / 0.12) * uMoonVis;
          c = mix(c, vec3(0.75, 0.85, 1.0), clamp(exp(-r / 0.035) * 0.55, 0.0, 1.0) * uMoonVis);
          float R = 0.032;
          if (r > R * 1.5) return c;
          vec3 up = abs(m.y) > 0.99 ? vec3(1, 0, 0) : vec3(0, 1, 0);
          vec3 tx = normalize(cross(up, m));
          vec3 ty = cross(m, tx);
          vec2 q = vec2(dot(d - m, tx), dot(d - m, ty)) / R;
          // pale disc with soft grey maria and a few craters
          float maria = smoothstep(0.45, 0.65, qNoise(q * 2.2 + 4.0) * 0.6 + qNoise(q * 4.5 + 9.0) * 0.4);
          vec3 moon = mix(vec3(0.98, 0.98, 0.95), vec3(0.82, 0.83, 0.86), maria * 0.75);
          vec2 cq = q * 3.5;
          vec2 ci = floor(cq);
          float ch = qHash(ci + 7.0);
          float cd = length(fract(cq) - 0.5 - (vec2(qHash(ci + 1.0), qHash(ci + 2.0)) - 0.5) * 0.3);
          moon = mix(moon, moon * 0.88, step(0.6, ch) * smoothstep(0.2, 0.14, cd));
          moon *= mix(0.88, 1.0, sqrt(max(0.0, 1.0 - dot(q, q))));
          return mix(c, moon, fill(length(q) - 1.0, uPix / R) * uMoonVis);
        }

        /** Stars: plain dots, sparse, each slowly growing and shrinking at its own pace. */
        vec3 paintStars(vec3 d, vec3 c) {
          float night = uWeights.w;
          if (night < 0.01) return c;
          vec3 cell = floor(d * 45.0);
          float h = fract(sin(dot(cell, vec3(127.1, 311.7, 74.7))) * 43758.5453);
          if (h > 0.095) return c;
          vec3 h3 = fract(sin(vec3(dot(cell, vec3(12.9, 78.2, 37.7)), dot(cell, vec3(93.9, 67.3, 11.1)), dot(cell, vec3(41.2, 29.8, 83.4)))) * 43758.5453);
          vec3 sp = normalize(cell + 0.38 + 0.24 * h3);
          if (any(notEqual(floor(sp * 45.0), cell))) return c;
          float tw = 0.5 + 0.5 * sin(uTime * (0.9 + 2.2 * h3.x) + h3.y * 40.0);
          float radius = mix(0.0008, 0.0017, fract(h * 37.0)) * (0.45 + 0.75 * tw);
          float k = fill(length(d - sp) - radius, uPix * 0.6);
          return mix(c, vec3(1.0, 0.98, 0.92), k * night * smoothstep(-0.62, -0.42, d.y));   // down to ~35° below the horizon, where the camera looks
        }

        void main() {
          vec3 d = normalize(vDir);
          vec4 w = uWeights;
          vec3 c = qSkyGrad(d, w);
          // faint wisps high up
          float el = asin(clamp(d.y, -1.0, 1.0));
          float az = atan(d.z, d.x);
          float wisp = smoothstep(0.62, 0.8, qNoise(vec2(az * 2.2 + el * 3.0, el * 22.0))) * smoothstep(0.06, 0.3, d.y) * (1.0 - w.w);
          c = mix(c, Q_PHASE(uSkyHor, w), wisp * 0.22);
          c = paintHorizonGlow(d, c);
          c = paintStars(d, c);
          if (uSunVis > 0.001) c = paintSun(d, c);
          if (uMoonVis > 0.001) c = paintMoon(d, c);
          // clouds in front of everything; a low sun warms their lit side
          vec3 lit = Q_PHASE(uCloudLit, w);
          vec3 shade = Q_PHASE(uCloudShade, w);
          lit = mix(lit, vec3(1.0, 0.82, 0.58), sunLow() * uSunVis * 0.5);
          c = paintClouds(d, c, lit, shade, Q_PHASE(uSkyBel, w));
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }
      `,
      side: BackSide,
      depthWrite: false,
    });
    this.mesh = new Mesh(new SphereGeometry(900, 64, 32), this.material);
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
  }


  /** Pixel size in radians for the shader's anti-aliasing (call on resize). */
  setView(fovDeg: number, heightPx: number): void {
    this.material.uniforms.uPix.value = (2 * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, heightPx);
  }

  /** Keep the dome centred on the camera so it behaves like a true skybox. */
  follow(x: number, y: number, z: number): void {
    this.mesh.position.set(x, y, z);
  }
}
