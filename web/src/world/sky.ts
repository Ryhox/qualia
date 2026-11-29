import {
  BackSide,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector4,
  LinearFilter,
  LinearMipmapLinearFilter,
} from 'three';

/**
 * The skybox: four painted 360° panoramas (rendered in Blender) cross-faded by
 * the day cycle. Pure texture — no cloud objects in the scene.
 */
const FILES = ['sky_morning.webp', 'sky_day.webp', 'sky_evening.webp', 'sky_night.webp'];

export class Sky {
  readonly mesh: Mesh;
  /** Blend weights: morning, day, evening, night. */
  readonly weights = new Vector4(0, 1, 0, 0);
  private material: ShaderMaterial;

  constructor(readonly textures: Texture[]) {
    this.material = new ShaderMaterial({
      uniforms: {
        tMorning: { value: textures[0] },
        tDay: { value: textures[1] },
        tEvening: { value: textures[2] },
        tNight: { value: textures[3] },
        uWeights: { value: this.weights },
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
        uniform sampler2D tMorning, tDay, tEvening, tNight;
        uniform vec4 uWeights;
        varying vec3 vDir;
        const float PI = 3.141592653589793;
        void main() {
          vec3 d = normalize(vDir);
          // equirectangular mapping measured from the Blender panorama render
          vec2 uv = vec2(0.5 + atan(d.z, d.x) / (2.0 * PI), 0.5 + asin(clamp(d.y, -1.0, 1.0)) / PI);
          // avoid the seam's mip jump: sample with an explicit gradient from a continuous coordinate
          vec2 uvAlt = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
          vec2 dx = dFdx(uvAlt), dy = dFdy(uvAlt);
          vec3 c = vec3(0.0);
          if (uWeights.x > 0.001) c += textureGrad(tMorning, uv, dx, dy).rgb * uWeights.x;
          if (uWeights.y > 0.001) c += textureGrad(tDay, uv, dx, dy).rgb * uWeights.y;
          if (uWeights.z > 0.001) c += textureGrad(tEvening, uv, dx, dy).rgb * uWeights.z;
          if (uWeights.w > 0.001) c += textureGrad(tNight, uv, dx, dy).rgb * uWeights.w;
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

  static async load(base: string): Promise<Sky> {
    const loader = new TextureLoader();
    const textures = await Promise.all(
      FILES.map(async (f) => {
        const t = await loader.loadAsync(`${base}${f}`);
        t.colorSpace = SRGBColorSpace;
        t.minFilter = LinearMipmapLinearFilter;
        t.magFilter = LinearFilter;
        t.anisotropy = 4;
        return t;
      }),
    );
    return new Sky(textures);
  }

  /** Keep the dome centred on the camera so it behaves like a true skybox. */
  follow(x: number, y: number, z: number): void {
    this.mesh.position.set(x, y, z);
  }
}
