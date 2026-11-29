import {
  Camera,
  Color,
  DepthTexture,
  HalfFloatType,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { G } from './globals';

/**
 * Final image: ink outlines from the depth buffer (only on the near side of a
 * silhouette, so lines stay crisp and thin), height fog below the island (the
 * world fades into an endless haze), light shafts from the sun (radial
 * samples toward the sun's screen position, counting how much open sky lies
 * on the way — trees and the island cast visible rays), a soft lavender
 * vignette and a light paper grain.
 */
const RAY_SAMPLES = window.matchMedia('(pointer: coarse)').matches ? 12 : 24;
const tmpSun = new Vector4();
const tmpFwd = new Vector3();
export class Post {
  readonly target: WebGLRenderTarget;
  private quadScene = new Scene();
  private quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly material: ShaderMaterial;

  readonly settings = { ink: 1.0, inkWidth: 1.0, grain: 0.035, fogTop: -22, fogBottom: -110, rays: 0.55, vignette: 0.16 };

  constructor(w: number, h: number) {
    this.target = new WebGLRenderTarget(w, h, {
      type: HalfFloatType,
      samples: 4,
      depthTexture: new DepthTexture(w, h),
    });
    this.material = new ShaderMaterial({
      uniforms: {
        tColor: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        uNear: { value: 0.1 },
        uFar: { value: 2000 },
        uProjInv: { value: null },
        uViewInv: { value: null },
        uTexel: { value: new Vector2(1 / w, 1 / h) },
        uInk: G.uInk,
        uInkAmount: { value: 1 },
        uInkWidth: { value: 1 },
        uHaze: G.uHorizon,
        uFog: { value: new Vector2(-4, -70) },
        uGrain: { value: 0.035 },
        uCamPos: { value: null },
        uSunUV: { value: new Vector2(0.5, 1.5) },
        uRayAmt: { value: 0 },
        uRayColor: { value: new Color(1, 0.93, 0.78) },
        uVignette: { value: 0.16 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tColor;
        uniform sampler2D tDepth;
        uniform float uNear, uFar;
        uniform mat4 uProjInv, uViewInv;
        uniform vec2 uTexel;
        uniform vec3 uInk, uHaze, uCamPos;
        uniform float uInkAmount, uInkWidth, uGrain;
        uniform vec2 uFog;
        uniform vec2 uSunUV;
        uniform float uRayAmt, uVignette;
        uniform vec3 uRayColor;
        varying vec2 vUv;

        float invZ(vec2 uv) {
          float d = texture2D(tDepth, uv).x;
          float vz = perspectiveDepthToViewZ(d, uNear, uFar);
          return 1.0 / max(-vz, 1e-3);
        }
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

        void main() {
          vec4 src = texture2D(tColor, vUv);
          vec3 col = src.rgb;
          float d0 = texture2D(tDepth, vUv).x;
          vec2 o = uTexel * uInkWidth;
          float c = invZ(vUv);
          float l = invZ(vUv - vec2(o.x, 0.0));
          float r = invZ(vUv + vec2(o.x, 0.0));
          float t = invZ(vUv + vec2(0.0, o.y));
          float b = invZ(vUv - vec2(0.0, o.y));
          float tl = invZ(vUv + vec2(-o.x, o.y));
          float br = invZ(vUv + vec2(o.x, -o.y));
          float tr = invZ(vUv + vec2(o.x, o.y));
          float bl = invZ(vUv + vec2(-o.x, -o.y));
          // second derivative of inverse depth: ~0 on planes, large at silhouettes
          float lap = max(0.0, 2.0 * c - l - r) + max(0.0, 2.0 * c - t - b)
                    + 0.5 * (max(0.0, 2.0 * c - tl - br) + max(0.0, 2.0 * c - tr - bl));
          float edge = smoothstep(0.05, 0.12, lap / c);
          edge *= step(d0, 0.99999);

          // world position for the height fog
          if (d0 < 0.99999) {
            vec4 ndc = vec4(vUv * 2.0 - 1.0, d0 * 2.0 - 1.0, 1.0);
            vec4 vp = uProjInv * ndc;
            vp /= vp.w;
            vec3 wp = (uViewInv * vp).xyz;
            float fog = smoothstep(uFog.x, uFog.y, wp.y);
            float far = smoothstep(220.0, 600.0, length(wp - uCamPos));
            col = mix(col, uHaze, max(fog, far));
            edge *= 1.0 - fog;
          }
          // src.a < 1 where water covers the pixel: its ink lines belong to what lies behind
          col = mix(col, uInk, edge * uInkAmount * clamp(src.a, 0.0, 1.0));

          // light shafts: march toward the sun and count the open sky on the way
          if (uRayAmt > 0.002) {
            float aspect = uTexel.y / uTexel.x;
            vec2 delta = (uSunUV - vUv) / float(${RAY_SAMPLES});
            vec2 p = vUv + delta * hash(gl_FragCoord.xy);
            float acc = 0.0;
            float w = 1.0;
            float wsum = 0.0;
            for (int i = 0; i < ${RAY_SAMPLES}; i++) {
              p += delta;
              vec2 cp = clamp(p, vec2(0.001), vec2(0.999));
              acc += step(0.99999, texture2D(tDepth, cp).x) * w;
              wsum += w;
              w *= 0.95;
            }
            acc /= wsum;
            float dist = length((uSunUV - vUv) * vec2(aspect, 1.0));
            // shafts show over the world; over the open sky only a little (the sky paints its own halo)
            float onSky = step(0.99999, d0);
            col += uRayColor * acc * exp(-dist * 1.8) * uRayAmt * (1.0 - onSky * 0.8);
          }
          // soft lavender vignette
          float vg = smoothstep(0.42, 1.05, length((vUv - 0.5) * vec2(uTexel.y / uTexel.x, 1.0) * 1.15));
          col = mix(col, col * vec3(0.88, 0.87, 0.95), vg * uVignette);
          // paper grain
          float g = hash(floor(vUv / uTexel)) - 0.5;
          col *= 1.0 + g * uGrain;
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.quadScene.add(new Mesh(new PlaneGeometry(2, 2), this.material));
  }

  setSize(w: number, h: number): void {
    this.target.setSize(w, h);
    (this.material.uniforms.uTexel.value as Vector2).set(1 / w, 1 / h);
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    const cam = camera as PerspectiveCamera;
    const u = this.material.uniforms;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uProjInv.value = cam.projectionMatrixInverse;
    u.uViewInv.value = cam.matrixWorld;
    u.uCamPos.value = cam.position;
    u.uInkAmount.value = this.settings.ink;
    u.uInkWidth.value = this.settings.inkWidth * Math.max(1, renderer.getPixelRatio() * 0.8);
    u.uGrain.value = this.settings.grain;
    (u.uFog.value as Vector2).set(this.settings.fogTop, this.settings.fogBottom);
    u.uVignette.value = this.settings.vignette;
    // where the sun is on screen, and how much its rays should show
    tmpSun.set(cam.position.x + G.uSunDir.value.x * 500, cam.position.y + G.uSunDir.value.y * 500, cam.position.z + G.uSunDir.value.z * 500, 1);
    tmpSun.applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
    cam.getWorldDirection(tmpFwd);
    const facing = Math.min(1, Math.max(0, (tmpFwd.dot(G.uSunDir.value) + 0.15) / 0.6));
    if (tmpSun.w > 0) {
      (u.uSunUV.value as Vector2).set((tmpSun.x / tmpSun.w) * 0.5 + 0.5, (tmpSun.y / tmpSun.w) * 0.5 + 0.5);
      u.uRayAmt.value = this.settings.rays * G.uSunVis.value * facing * (0.6 + 0.4 * (1 - Math.min(1, Math.max(0, G.uSunUp.value) * 1.5)));
    } else {
      u.uRayAmt.value = 0;
    }
    // warmer rays when the sun is low
    const low = 1 - Math.min(1, Math.max(0, G.uSunUp.value) * 2);
    (u.uRayColor.value as Color).setRGB(1, 0.93 - 0.12 * low, 0.78 - 0.2 * low);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
  }
}
