import {
  Color,
  DataTexture,
  LinearFilter,
  Mesh,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
} from 'three';
import { G } from '../render/globals';
import { NOISE_GLSL } from '../render/glsl';
import type { Sky } from './sky';
import { WaterSim, SIM_EXT } from './waterSim';
import { distToStream, heightAt, ISLAND_RADIUS, POND, STREAMS, WATER_LEVEL } from './terrainShape';

/**
 * All the water on the island is ONE surface: pond and both streams, driven by
 * the GPU wave simulation (ripples travel, reflect at the banks, drift
 * downstream). It is see-through (the stream bed shows), absorbs light with
 * depth, reflects the sky, catches the sun, and foams at banks and in fast flow.
 */
const N = 224;

export class Water {
  readonly mesh: Mesh;
  readonly info: DataTexture;
  readonly sim: WaterSim;

  constructor(sky: Sky) {
    this.info = buildInfo();
    this.sim = new WaterSim(this.info);
    const material = new ShaderMaterial({
      uniforms: {
        tInfo: { value: this.info },
        tSim: { value: this.sim.texture },
        tSkyM: { value: sky.textures[0] },
        tSkyD: { value: sky.textures[1] },
        tSkyE: { value: sky.textures[2] },
        tSkyN: { value: sky.textures[3] },
        uSkyW: { value: sky.weights },
        uTime: G.uTime,
        uLightDir: G.uLightDir,
        uLitTint: G.uLitTint,
        uShadeTint: G.uShadeTint,
        uInk: G.uInk,
        uShallow: { value: new Color('#9fc9cf') },
        uDeep: { value: new Color('#4f8ea3') },
        uFoam: { value: new Color('#fbfaf5') },
        uExt: { value: SIM_EXT },
        uSimTexel: { value: 1 / 256 },
      },
      vertexShader: /* glsl */ `
        uniform sampler2D tSim;
        uniform float uExt;
        varying vec3 vW;
        varying vec2 vUv;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vUv = (w.xz + uExt) / (2.0 * uExt);
          w.y += texture2D(tSim, vUv).r * 0.9;
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tInfo, tSim, tSkyM, tSkyD, tSkyE, tSkyN;
        uniform vec4 uSkyW;
        uniform float uTime, uSimTexel, uExt;
        uniform vec3 uLightDir, uLitTint, uShadeTint, uInk, uShallow, uDeep, uFoam;
        varying vec3 vW;
        varying vec2 vUv;
        ${NOISE_GLSL}
        const float PI = 3.141592653589793;
        vec3 sky(vec3 d) {
          vec2 uv = vec2(0.5 + atan(d.z, d.x) / (2.0 * PI), 0.5 + asin(clamp(d.y, -1.0, 1.0)) / PI);
          return texture2D(tSkyM, uv).rgb * uSkyW.x + texture2D(tSkyD, uv).rgb * uSkyW.y
               + texture2D(tSkyE, uv).rgb * uSkyW.z + texture2D(tSkyN, uv).rgb * uSkyW.w;
        }
        vec2 detailGrad(vec2 q) {
          float e = 0.12;
          float c = qFbm(q);
          return vec2(qFbm(q + vec2(e, 0.0)) - c, qFbm(q + vec2(0.0, e)) - c) / e;
        }
        void main() {
          vec4 inf = texture2D(tInfo, vUv);
          float depth = inf.r;
          if (depth < 0.002) discard;
          vec2 flow = inf.gb * 2.0 - 1.0;
          float speed = length(flow);

          // simulated waves -> normal
          float hC = texture2D(tSim, vUv).r;
          float hx = texture2D(tSim, vUv + vec2(uSimTexel, 0.0)).r - texture2D(tSim, vUv - vec2(uSimTexel, 0.0)).r;
          float hz = texture2D(tSim, vUv + vec2(0.0, uSimTexel)).r - texture2D(tSim, vUv - vec2(0.0, uSimTexel)).r;
          float cell = 2.0 * uExt * uSimTexel;
          vec3 n = normalize(vec3(-hx * 0.9 / cell, 1.0, -hz * 0.9 / cell));
          // small flowing detail (two-phase flow map)
          float t = uTime * 0.35;
          float p0 = fract(t);
          float p1 = fract(t + 0.5);
          vec2 q = vW.xz * 1.4;
          vec2 g0 = detailGrad(q - flow * p0 * 2.5);
          vec2 g1 = detailGrad(q - flow * p1 * 2.5 + 3.7);
          vec2 gd = mix(g0, g1, abs(2.0 * p0 - 1.0));
          n = normalize(n + vec3(-gd.x, 0.0, -gd.y) * (0.05 + speed * 0.09));

          vec3 V = normalize(cameraPosition - vW);
          float ndv = max(dot(n, V), 0.0);
          float fres = 0.03 + 0.97 * pow(1.0 - ndv, 5.0);
          vec3 R = reflect(-V, n);
          R.y = abs(R.y);
          vec3 refl = sky(R);
          float absorb = 1.0 - exp(-depth * 3.2);
          vec3 body = mix(uShallow, uDeep, absorb) * uLitTint;
          vec3 col = mix(body, refl, clamp(fres * 0.9, 0.0, 1.0));
          // sun / moon glint
          float spec = pow(max(dot(R, normalize(uLightDir)), 0.0), 220.0);
          col += smoothstep(0.25, 0.6, spec) * uLitTint * 0.9;
          // foam: banks, wave crests, fast water
          float wob = qNoise(vW.xz * 3.0 + uTime * 0.5) * 0.025;
          float shore = smoothstep(0.06 + wob, 0.02 + wob, depth);
          float crest = smoothstep(0.012, 0.03, hC) * 0.5;
          float rapid = smoothstep(0.55, 0.95, speed) * smoothstep(0.55, 0.75, qNoise(vW.xz * 2.2 - flow * uTime * 3.0));
          float foam = clamp(max(shore, max(crest, rapid)), 0.0, 1.0);
          col = mix(col, uFoam * uLitTint, foam);
          col = mix(col, uInk * uShadeTint, smoothstep(0.008, 0.003, depth) * 0.6);
          float alpha = clamp(0.28 + absorb * 0.62 + fres * 0.35 + foam, 0.0, 0.96);
          gl_FragColor = vec4(col, alpha);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    const geo = new PlaneGeometry(2 * SIM_EXT, 2 * SIM_EXT, 220, 220);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new Mesh(geo, material);
    this.mesh.position.y = WATER_LEVEL;
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'water';
    this.material = material;
  }

  private material: ShaderMaterial;

  update(renderer: import('three').WebGLRenderer, dt: number): void {
    this.sim.step(renderer, dt);
    this.material.uniforms.tSim.value = this.sim.texture;
  }
}

function buildInfo(): DataTexture {
  const EXT = SIM_EXT;
  const data = new Uint8Array(N * N * 4);
  for (let row = 0; row < N; row++) {
    const z = -EXT + (2 * EXT * (row + 0.5)) / N;
    for (let col = 0; col < N; col++) {
      const x = -EXT + (2 * EXT * (col + 0.5)) / N;
      const i = (row * N + col) * 4;
      const r = Math.hypot(x, z);
      data[i + 1] = 128;
      data[i + 2] = 128;
      data[i + 3] = 255;
      if (r > ISLAND_RADIUS + 0.6) continue;
      const h = heightAt(x, z);
      const depth = Math.max(0, Math.min(1, WATER_LEVEL - h));
      let fx = 0;
      let fz = 0;
      if (h < 0.3) {
        for (const s of STREAMS) {
          const d = distToStream(x, z, s);
          const k = Math.max(0, 1 - d.d / (s.width * 1.1));
          // faster toward the rim, where the water starts to fall
          const rim = 0.6 + 0.4 * Math.min(1, Math.max(0, (r - 15) / 10));
          fx += d.tx * k * rim;
          fz += d.tz * k * rim;
        }
        const px = x - POND.x;
        const pz = z - POND.z;
        const pr = Math.hypot(px, pz);
        if (pr < POND.r * 1.3) {
          const k = 0.12 * Math.max(0, 1 - pr / (POND.r * 1.3));
          fx += (-pz / (pr + 1e-3)) * k;
          fz += (px / (pr + 1e-3)) * k;
        }
      }
      data[i] = Math.round(depth * 255);
      data[i + 1] = Math.round(Math.max(0, Math.min(1, fx * 0.5 + 0.5)) * 255);
      data[i + 2] = Math.round(Math.max(0, Math.min(1, fz * 0.5 + 0.5)) * 255);
    }
  }
  const tex = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
