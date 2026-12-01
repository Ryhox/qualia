import { MathUtils, Quaternion, Vector3 } from 'three';
import { inFord, walkHeight } from '../world/fords';
import { heightAt } from '../world/terrainShape';
import type { Nav, Spot } from './nav';

const WALK_SPEED = 1.05;
const UP = new Vector3(0, 1, 0);
/** Held up: directions to slip past an edge (radians off her heading). */
const SLIP = [0.5, -0.5, 1.1, -1.1, 1.5, -1.5];
/** No progress for this long (seconds): find another way. */
const HELD_UP = 1.2;
const MAX_REPLANS = 3;

const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** Walking: following a way over the land, turning, speeding up and slowing down. */
export class Movement {
  readonly position = new Vector3();
  heading = 0;
  speed = 0;
  /** How fast she walks compared to normal. */
  pace = 1;
  private path: Spot[] = [];
  private faceHeading: number | null = null;
  private closest = Infinity;
  private heldUp = 0;
  private replans = 0;

  constructor(start: Vector3, private nav: Nav) {
    this.position.copy(start);
    this.position.y = walkHeight(start.x, start.z);
  }

  get walking(): boolean {
    return this.path.length > 0;
  }

  distanceTo(p: Spot): number {
    return Math.hypot(p.x - this.position.x, p.z - this.position.z);
  }

  /** Stroll to a random reachable spot nearby. False if there is none. */
  wander(): boolean {
    const p = this.position;
    // now and then a longer walk, maybe over the stepping stones
    for (let k = 0; k < 4 && Math.random() < 0.2; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * 19;
      const far = { x: Math.cos(a) * d, z: Math.sin(a) * d };
      if (!inFord(far.x, far.z) && this.walkTo(far)) return true;
    }
    for (let k = 0; k < 60; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = 3 + Math.random() * 8;
      const spot = { x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d };
      if (!inFord(spot.x, spot.z) && this.nav.lineClear(p, spot)) {
        this.follow([spot]);
        return true;
      }
    }
    return false;
  }

  /** Walk round things to a spot. False if she cannot get there. */
  walkTo(spot: Spot): boolean {
    const path = this.nav.findPath(this.position, spot);
    if (!path) return false;
    this.follow(path);
    return true;
  }

  /** Walk up to something standing at `p`, as close as `gap` from its centre. */
  approach(p: Spot, gap: number): boolean {
    const here = Math.atan2(this.position.x - p.x, this.position.z - p.z);
    for (let k = 0; k < 16; k++) {
      // the side she comes from first, then further and further round
      const a = here + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
      if (this.walkTo({ x: p.x + Math.sin(a) * gap, z: p.z + Math.cos(a) * gap })) return true;
    }
    return false;
  }

  /** Walk away from something. */
  retreat(p: Spot, dist: number): boolean {
    const away = Math.atan2(this.position.x - p.x, this.position.z - p.z);
    for (let k = 0; k < 9; k++) {
      const a = away + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.3;
      if (this.walkTo({ x: p.x + Math.sin(a) * dist, z: p.z + Math.cos(a) * dist })) return true;
    }
    return false;
  }

  stop(): void {
    this.path = [];
    this.faceHeading = null;
  }

  /** Turn on the spot toward a point. */
  face(x: number, z: number): void {
    this.path = [];
    this.faceHeading = Math.atan2(x - this.position.x, z - this.position.z);
  }

  /** Steepness of the ground here (rise over run). Stepping stones are no place to rest. */
  slope(): number {
    if (inFord(this.position.x, this.position.z)) return 1;
    const n = this.groundNormal(new Vector3());
    return Math.hypot(n.x, n.z) / n.y;
  }

  groundNormal(out: Vector3): Vector3 {
    const { x, z } = this.position;
    const e = 0.4;
    return out
      .set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e))
      .normalize();
  }

  /** Orientation: heading, leaned onto the slope by `tilt` (1 = lying flat on the ground). */
  orientation(out: Quaternion, tilt: number): Quaternion {
    out.setFromAxisAngle(UP, this.heading);
    if (tilt > 0.001) {
      const n = this.groundNormal(new Vector3()).lerp(UP, 1 - tilt).normalize();
      out.premultiply(new Quaternion().setFromUnitVectors(UP, n));
    }
    return out;
  }

  update(dt: number): void {
    const p = this.position;
    let want = this.faceHeading;
    let goal = 0;
    const last = this.path.length === 1;
    if (this.path.length && this.distanceTo(this.path[0]) < (last ? 0.08 : 0.2)) {
      this.path.shift();
      this.closest = Infinity;
    }
    this.watchProgress(dt);
    if (this.path.length) {
      const to = this.path[0];
      const dist = this.distanceTo(to);
      want = Math.atan2(to.x - p.x, to.z - p.z);
      // slow down while turning round and while arriving
      const off = Math.abs(angleDiff(want, this.heading));
      goal = WALK_SPEED * this.pace * MathUtils.clamp(1.25 - off, 0, 1);
      if (this.path.length === 1) goal *= MathUtils.clamp(dist / 0.7, 0.35, 1);
    }
    if (want !== null) this.heading += angleDiff(want, this.heading) * (1 - Math.exp(-dt * 5));
    this.speed = goal > this.speed ? Math.min(goal, this.speed + dt * 2.2) : Math.max(goal, this.speed - dt * 3.2);

    if (this.speed > 0) {
      // a step into something solid or wet is not taken; she slips along its edge instead
      const step = (off: number, k: number): boolean => {
        const x = p.x + Math.sin(this.heading + off) * this.speed * k * dt;
        const z = p.z + Math.cos(this.heading + off) * this.speed * k * dt;
        if (!this.nav.free(x, z, p)) return false;
        p.x = x;
        p.z = z;
        return true;
      };
      if (!step(0, 1) && !SLIP.some((off) => step(off, 0.6))) this.speed = 0;
    }
    p.y = walkHeight(p.x, p.z);
  }

  /** Not getting any closer: plan again from here, and give up after a few times. */
  private watchProgress(dt: number): void {
    if (!this.path.length) return;
    const d = this.distanceTo(this.path[0]);
    if (d < this.closest - 0.02) {
      this.closest = d;
      this.heldUp = 0;
      return;
    }
    this.heldUp += dt;
    if (this.heldUp < HELD_UP) return;
    this.heldUp = 0;
    this.closest = Infinity;
    this.path = this.replans++ < MAX_REPLANS ? (this.nav.findPath(this.position, this.path[this.path.length - 1]) ?? []) : [];
  }

  private follow(path: Spot[]): void {
    this.path = path;
    this.faceHeading = null;
    this.closest = Infinity;
    this.heldUp = 0;
    this.replans = 0;
  }
}
