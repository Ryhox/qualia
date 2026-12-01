import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Mesh,
  Object3D,
  OrthographicCamera,
  Scene,
  SkinnedMesh,
  Vector3,
  WebGLRenderer,
} from 'three';
import { characterMaterial, type MaterialSlot } from './characterModel';

/** Toward the light of the preview. */
const LIGHT = new Vector3(-0.45, 0.55, 1).normalize();

/** The part of a mesh that moves with one bone, in the bind pose. */
function partOf(mesh: SkinnedMesh, bone: Object3D): BufferGeometry | null {
  const { geometry: g } = mesh;
  const skin = g.getAttribute('skinIndex');
  const weight = g.getAttribute('skinWeight');
  const index = g.getIndex()!;
  const on = (v: number): boolean => {
    for (let k = 0; k < 4; k++) {
      if (weight.getComponent(v, k) > 0.5 && mesh.skeleton.bones[skin.getComponent(v, k)] === bone) return true;
    }
    return false;
  };
  const keep: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const tri = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (tri.every(on)) keep.push(...tri);
  }
  if (!keep.length) return null;
  const out = new BufferGeometry();
  out.setAttribute('position', g.getAttribute('position') as BufferAttribute);
  out.setAttribute('normal', g.getAttribute('normal') as BufferAttribute);
  out.setIndex(keep);
  return out;
}

/**
 * Her real head in 3D, seen straight from the front in always the same
 * daylight: what the drawing sheet shows behind a hat or glasses. Draws into
 * its own canvas, only when the eyes move.
 */
export class HeadPreview {
  readonly canvas = document.createElement('canvas');
  private renderer: WebGLRenderer | null = null;
  private scene = new Scene();
  private camera: OrthographicCamera;
  private blink = { value: 0 };

  constructor(meshes: Mesh[], head: Object3D, view: { size: number; left: number; top: number }) {
    const daylight = {
      uLitTint: { value: new Color('#fff0d2') },
      uShadeTint: { value: new Color('#f0eaf6') },
      uCloudShadow: { value: 0 },
      uQLightDir: { value: LIGHT },
    };
    for (const m of meshes) {
      const geometry = partOf(m as SkinnedMesh, head);
      if (!geometry) continue;
      const slot = m.userData.slot as MaterialSlot;
      this.scene.add(new Mesh(geometry, characterMaterial(slot, m, this.blink, daylight)));
    }
    const sun = new DirectionalLight(0xffffff, 1);
    sun.position.copy(LIGHT).multiplyScalar(5);
    this.scene.add(sun, sun.target);
    this.camera = new OrthographicCamera(view.left, view.left + view.size, view.top, view.top - view.size, 0.1, 10);
    this.camera.position.set(0, 0, 4);
  }

  /** `blink`: 0 eyes open .. 1 closed. */
  render(blink: number): void {
    if (!this.renderer) {
      this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(1024, 1024, false);
    }
    this.blink.value = blink;
    this.renderer.render(this.scene, this.camera);
  }
}
