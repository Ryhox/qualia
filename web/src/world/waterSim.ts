import {
  DataTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { STREAMS } from './terrainShape';

/**
 * GPU water simulation: the 2D wave equation on a height field covering the
 * island, advected along the stream flow. Banks reflect waves (the water mask
 * comes from the terrain), drops create ripples, and the streams keep
 * disturbing the surface so it is always alive.
 *   r = height, g = previous height
 */
export const SIM_EXT = 26;
const SIZE = 256;

export class WaterSim {
  private a: WebGLRenderTarget;
  private b: WebGLRenderTarget;
  private scene = new Scene();
  private cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: ShaderMaterial;
  private drops: Vector4[] = [];
  private t = 0;

  constructor(info: DataTexture) {
    const opts = { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false };
    this.a = new WebGLRenderTarget(SIZE, SIZE, opts);
    this.b = new WebGLRenderTarget(SIZE, SIZE, opts);
    this.mat = new ShaderMaterial({
      uniforms: {
        tPrev: { value: null },
        tInfo: { value: info },
        uTexel: { value: new Vector2(1 / SIZE, 1 / SIZE) },
        uDrop: { value: new Vector4(0, 0, 0, 0) },
        uDrop2: { value: new Vector4(0, 0, 0, 0) },
        uAdvect: { value: 0.0016 },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tPrev;
        uniform sampler2D tInfo;
        uniform vec2 uTexel;
        uniform vec4 uDrop;   // xy = uv, z = radius (uv), w = strength
        uniform vec4 uDrop2;
        uniform float uAdvect;
        varying vec2 vUv;
        void main() {
          vec4 info = texture2D(tInfo, vUv);
          float wet = step(0.002, info.r);
          vec2 flow = info.gb * 2.0 - 1.0;
          vec2 uv = vUv - flow * uAdvect;              // carry ripples downstream
          vec4 s = texture2D(tPrev, uv);
          float h = s.r;
          float hp = s.g;
          float n = texture2D(tPrev, uv + vec2(uTexel.x, 0.0)).r + texture2D(tPrev, uv - vec2(uTexel.x, 0.0)).r
                  + texture2D(tPrev, uv + vec2(0.0, uTexel.y)).r + texture2D(tPrev, uv - vec2(0.0, uTexel.y)).r;
          float hn = 2.0 * h - hp + 0.48 * (n - 4.0 * h);
          hn *= 0.988;
          float d1 = length((vUv - uDrop.xy) / max(uDrop.z, 1e-5));
          hn += uDrop.w * exp(-d1 * d1 * 2.0);
          float d2 = length((vUv - uDrop2.xy) / max(uDrop2.z, 1e-5));
          hn += uDrop2.w * exp(-d2 * d2 * 2.0);
          hn *= wet;                                     // banks: fixed boundary -> reflection
          gl_FragColor = vec4(clamp(hn, -0.4, 0.4), h * wet, 0.0, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.scene.add(new Mesh(new PlaneGeometry(2, 2), this.mat));
    void FloatType;
    void NearestFilter;
  }

  get texture() {
    return this.a.texture;
  }

  /** A drop at world (x, z). */
  drop(x: number, z: number, radius = 0.35, strength = 0.12): void {
    this.drops.push(new Vector4((x + SIM_EXT) / (2 * SIM_EXT), (z + SIM_EXT) / (2 * SIM_EXT), radius / (2 * SIM_EXT), strength));
  }

  step(renderer: WebGLRenderer, dt: number): void {
    this.t += dt;
    // the streams keep the surface moving: small disturbances along their course
    if (Math.random() < dt * 9) {
      const s = STREAMS[Math.random() < 0.6 ? 0 : 1];
      const p = s.points[Math.floor(Math.random() * (s.points.length - 6))];
      this.drop(p[0] + (Math.random() - 0.5) * s.width * 0.6, p[1] + (Math.random() - 0.5) * s.width * 0.6, 0.22, 0.03);
    }
    const prevTarget = renderer.getRenderTarget();
    for (let i = 0; i < 2; i++) {
      const d1 = this.drops.shift();
      const d2 = this.drops.shift();
      this.mat.uniforms.uDrop.value.copy(d1 ?? new Vector4());
      this.mat.uniforms.uDrop2.value.copy(d2 ?? new Vector4());
      this.mat.uniforms.tPrev.value = this.a.texture;
      renderer.setRenderTarget(this.b);
      renderer.render(this.scene, this.cam);
      const tmp = this.a;
      this.a = this.b;
      this.b = tmp;
    }
    renderer.setRenderTarget(prevTarget);
  }
}
