import { PerspectiveCamera, Ray, Raycaster, Scene, Vector2, Vector3 } from 'three';
import type { Obstacle } from '../character/nav';
import { inFord } from '../world/fords';
import { heightAt, heightFast, ISLAND_RADIUS } from '../world/terrainShape';
import { DrawnThings, type Kind } from './drawnThings';

const EDGE = 1.6;
const CLICK_MS = 300;
const CLICK_PX = 7;

/** Where a ray meets the ground, or null. */
export function groundHit(ray: Ray, out: Vector3): Vector3 | null {
  const inside = (t: number) => {
    ray.at(t, out);
    return Math.hypot(out.x, out.z) < ISLAND_RADIUS && out.y < heightFast(out.x, out.z);
  };
  const step = 0.25;
  for (let t = step; t < 120; t += step) {
    if (!inside(t)) continue;
    let a = t - step;
    let b = t;
    for (let i = 0; i < 8; i++) {
      const m = (a + b) / 2;
      if (inside(m)) b = m;
      else a = m;
    }
    ray.at(b, out);
    return out;
  }
  return null;
}

/**
 * Putting the selected drawing into the world: a see-through preview follows
 * the cursor over the ground (reddish where it cannot stand); a click places it.
 */
export class Placer {
  private kind: Kind | null = null;
  private ray = new Raycaster();
  private ndc = new Vector2();
  private at = new Vector3();
  private hovering = false;
  private valid = false;
  private down = { t: 0, x: 0, y: 0 };

  constructor(
    private dom: HTMLElement,
    private camera: PerspectiveCamera,
    private scene: Scene,
    private obstacles: Obstacle[],
    private her: Vector3,
    private onPlace: (kind: Kind, x: number, z: number) => void,
  ) {
    dom.addEventListener('pointermove', (e) => this.aim(e));
    dom.addEventListener('pointerdown', (e) => {
      this.down = { t: performance.now(), x: e.clientX, y: e.clientY };
      this.aim(e);
    });
    dom.addEventListener('pointerleave', () => (this.hovering = false));
    dom.addEventListener('pointerup', (e) => {
      if (!this.kind || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y);
      if (moved > CLICK_PX || performance.now() - this.down.t > CLICK_MS) return; // it was a drag
      this.aim(e);
      this.update();
      if (this.valid) this.onPlace(this.kind, this.at.x, this.at.z);
    });
  }

  get active(): boolean {
    return this.kind !== null;
  }

  select(kind: Kind | null): void {
    if (this.kind) this.scene.remove(this.kind.sprite.ghost);
    this.kind = kind;
    this.hovering = false;
    if (kind) {
      kind.sprite.ghost.visible = false;
      this.scene.add(kind.sprite.ghost);
    }
    this.dom.style.cursor = kind ? 'none' : '';
  }

  /** Once per frame (the camera may move under a resting cursor). */
  update(): void {
    if (!this.kind) return;
    const { ghost } = this.kind.sprite;
    this.ray.setFromCamera(this.ndc, this.camera);
    const hit = this.hovering ? groundHit(this.ray.ray, this.at) : null;
    ghost.visible = !!hit;
    this.valid = !!hit && this.canStand(this.kind, hit.x, hit.z);
    this.dom.style.cursor = hit ? 'none' : 'not-allowed';
    if (!hit) return;
    ghost.position.set(hit.x, heightAt(hit.x, hit.z) - 0.02, hit.z);
    this.kind.sprite.setGhost(this.valid);
  }

  private aim(e: PointerEvent): void {
    const r = this.dom.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.hovering = true;
  }

  /** Dry ground away from the edge, not inside something else and not on top of her. */
  private canStand(kind: Kind, x: number, z: number): boolean {
    const r = DrawnThings.radiusOf(kind);
    if (Math.hypot(x, z) > ISLAND_RADIUS - EDGE) return false;
    if (heightAt(x, z) < 0.08 || inFord(x, z)) return false;
    if (Math.hypot(x - this.her.x, z - this.her.z) < r + 0.5) return false;
    return !this.obstacles.some((o) => Math.hypot(x - o.x, z - o.z) < o.r + r);
  }
}
