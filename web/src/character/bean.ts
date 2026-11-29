import { CapsuleGeometry, Group, Mesh, SphereGeometry, Vector3 } from 'three';
import { createToonMaterial } from '../render/toonMaterial';
import { distToStream, heightAt, POND, STREAMS } from '../world/terrainShape';

/**
 * Placeholder for her: a soft "bean" (cream body, two calm eyes) that wanders
 * around on dry land for now. The real VRM model replaces this later — the rest
 * of the app only uses `root`, `head` and `update()`.
 */
export class Bean {
  readonly root = new Group();
  /** World position of the top of the head (speech bubble anchor). */
  readonly head = new Vector3();
  private body: Mesh;
  private target = new Vector3();
  private wait = 1.5;
  private speed = 0;
  private heading = 0;
  private t = 0;

  constructor(start = new Vector3(2.5, 0, -3), private obstacles: Array<{ x: number; z: number; r: number }> = []) {
    const bodyMat = createToonMaterial({ lit: '#f3e9dc', shade: '#cbbfcf' });
    const eyeMat = createToonMaterial({ lit: '#3a3a46', shade: '#2c2c36' });
    this.body = new Mesh(new CapsuleGeometry(0.32, 0.62, 8, 20), bodyMat);
    this.body.position.y = 0.32 + 0.31;
    this.body.castShadow = true;
    const eyeGeo = new SphereGeometry(0.045, 12, 8);
    for (const x of [-0.11, 0.11]) {
      const e = new Mesh(eyeGeo, eyeMat);
      e.position.set(x, 0.32, 0.29);
      e.scale.set(1, 1.35, 0.5);
      this.body.add(e);
    }
    this.root.add(this.body);
    this.root.position.copy(start);
    this.root.position.y = heightAt(start.x, start.z);
    this.pickTarget();
  }

  private isLand(x: number, z: number): boolean {
    if (Math.hypot(x, z) > 21) return false;
    if (heightAt(x, z) < 0.12) return false;
    if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 0.8) return false;
    if (this.obstacles.some((o) => Math.hypot(x - o.x, z - o.z) < o.r + 0.45)) return false;
    return !STREAMS.some((s) => distToStream(x, z, s).d < s.width * 0.5 + 0.7);
  }

  private pathClear(from: Vector3, to: Vector3): boolean {
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      if (!this.isLand(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t)) return false;
    }
    return true;
  }

  private pickTarget(): void {
    const p = this.root.position;
    for (let k = 0; k < 60; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = 3 + Math.random() * 8;
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      const cand = new Vector3(x, 0, z);
      if (this.isLand(x, z) && this.pathClear(p, cand)) {
        this.target.copy(cand);
        return;
      }
    }
    this.target.set(2.5, 0, -3); // fall back to the meadow in the middle
  }

  update(dt: number): void {
    this.t += dt;
    const p = this.root.position;
    const to = new Vector3(this.target.x - p.x, 0, this.target.z - p.z);
    const dist = to.length();
    if (this.wait > 0) {
      this.wait -= dt;
      this.speed = Math.max(0, this.speed - dt * 3);
      if (this.wait <= 0) this.pickTarget();
    } else if (dist < 0.3) {
      this.wait = 1 + Math.random() * 3.5;
    } else {
      const want = Math.atan2(to.x, to.z);
      let d = want - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += d * Math.min(1, dt * 4);
      this.speed = Math.min(1.1, this.speed + dt * 2.5);
    }
    p.x += Math.sin(this.heading) * this.speed * dt;
    p.z += Math.cos(this.heading) * this.speed * dt;
    p.y = heightAt(p.x, p.z);
    this.root.rotation.y = this.heading;
    // little walking bob and a breathing squash when standing
    const walk = this.speed / 1.1;
    this.body.position.y = 0.63 + Math.abs(Math.sin(this.t * 9)) * 0.06 * walk;
    const breathe = 1 + Math.sin(this.t * 2.2) * 0.015 * (1 - walk);
    this.body.scale.set(1 / Math.sqrt(breathe), breathe, 1 / Math.sqrt(breathe));
    this.body.rotation.z = Math.sin(this.t * 4.5) * 0.04 * walk;
    this.head.set(p.x, p.y + 1.45, p.z);
  }
}
