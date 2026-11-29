import { MathUtils, PerspectiveCamera, TOUCH, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * Camera locked on her: looking down at her from 30° above the horizon,
 * following her smoothly. Drag orbits all the way around her and tilts a
 * little (24°-36° elevation); wheel / pinch zooms. No panning.
 * (Angles below are polar angles, measured from straight above.)
 */
const TILT = MathUtils.degToRad(90 - 30);
const TILT_MIN = MathUtils.degToRad(90 - 36);
const TILT_MAX = MathUtils.degToRad(90 - 24);

export class CameraRig {
  readonly camera: PerspectiveCamera;
  readonly controls: OrbitControls;
  private followed: Vector3 | null = null;
  private smooth = new Vector3();

  constructor(dom: HTMLElement, aspect: number) {
    this.camera = new PerspectiveCamera(38, aspect, 0.1, 2000);
    const dist = 18;
    this.camera.position.set(0, Math.cos(TILT) * dist, Math.sin(TILT) * dist);
    this.controls = new OrbitControls(this.camera, dom);
    const c = this.controls;
    c.target.set(0, 0.8, 0);
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.enablePan = false;
    c.rotateSpeed = 0.5;
    c.zoomSpeed = 0.8;
    c.minDistance = 5;
    c.maxDistance = 55;
    c.minPolarAngle = TILT_MIN;
    c.maxPolarAngle = TILT_MAX;
    c.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    c.update();
  }

  /** Keep the camera on this point (her). */
  follow(p: Vector3): void {
    this.followed = p;
    this.smooth.copy(p);
  }

  update(dt: number): void {
    const c = this.controls;
    if (this.followed) {
      this.smooth.lerp(this.followed, 1 - Math.exp(-dt * 4));
      const delta = this.smooth.clone().add(new Vector3(0, 0.8, 0)).sub(c.target);
      c.target.add(delta);
      this.camera.position.add(delta);
    }
    c.update();
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
