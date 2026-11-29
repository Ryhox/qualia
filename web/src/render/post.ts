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
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { G } from './globals';

/**
 * Final image: ink outlines from the depth buffer (only on the near side of a
 * silhouette, so lines stay crisp and thin), height fog below the island (the
 * world fades into an endless haze), and a light paper grain.
 */
export class Post {
  readonly target: WebGLRenderTarget;
  private quadScene = new Scene();
  private quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly material: ShaderMaterial;

  readonly settings = { ink: 1.0, inkWidth: 1.0, grain: 0.035, fogTop: -4, fogBottom: -70 };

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
        varying vec2 vUv;

        float invZ(vec2 uv) {
          float d = texture2D(tDepth, uv).x;
          float vz = perspectiveDepthToViewZ(d, uNear, uFar);
          return 1.0 / max(-vz, 1e-3);
        }
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

        void main() {
          vec3 col = texture2D(tColor, vUv).rgb;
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
            float far = smoothstep(120.0, 420.0, length(wp - uCamPos));
            col = mix(col, uHaze, max(fog, far));
            edge *= 1.0 - fog;
          }
          col = mix(col, uInk, edge * uInkAmount);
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
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
  }
}

export const HAZE_DEFAULT = new Color('#e3e8f1');
