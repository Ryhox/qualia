import { Group, Mesh, Vector3 } from 'three';
import { createDrawnSprite, type DrawnSprite } from './drawnSprite';
import type { Stroke } from './strokes';

/** Seconds a poof lasts. */
const LIFE = 0.75;

interface Puff {
  mesh: Mesh;
  velocity: Vector3;
  size: number;
  age: number;
  life: number;
}

/** A little drawn cloud: bumps round a circle. */
function cloud(): Stroke[] {
  const points: number[] = [];
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const r = 165 + Math.abs(Math.sin(a * 3.5)) * 60;
    points.push(256 + Math.cos(a) * r, 256 + Math.sin(a) * r);
  }
  return [
    { tool: 'fill', color: '#fbf6e9', width: 10, points, seed: 71 },
    { tool: 'line', color: '#4a4856', width: 12, points, seed: 72 },
  ];
}

/** Something vanishes in a burst of drawn clouds. */
export class Poof {
  readonly group = new Group();
  private sprite: DrawnSprite = createDrawnSprite(cloud(), 1)!;
  private puffs: Puff[] = [];

  burst(at: Vector3, width: number, height: number): void {
    const reach = Math.min(1.6, Math.max(0.25, Math.max(width, height) * 0.5));
    const n = 11;
    for (let i = 0; i < n; i++) {
      const mesh = this.sprite.create();
      mesh.castShadow = false;
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const up = Math.random();
      mesh.position.set(at.x + Math.cos(a) * width * 0.2, at.y + height * (0.1 + up * 0.7), at.z + Math.sin(a) * width * 0.2);
      mesh.scale.setScalar(0.001);
      this.group.add(mesh);
      this.puffs.push({
        mesh,
        velocity: new Vector3(Math.cos(a) * reach * 2.4, (0.3 + up) * reach * 1.3, Math.sin(a) * reach * 2.4),
        size: reach * (0.45 + Math.random() * 0.4),
        age: 0,
        life: LIFE * (0.65 + Math.random() * 0.35),
      });
    }
  }

  update(dt: number): void {
    for (const p of this.puffs) {
      p.age += dt;
      const t = Math.min(1, p.age / p.life);
      // out fast, then hang in the air
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.velocity.multiplyScalar(Math.exp(-dt * 5));
      // swell quickly, shrink away
      const s = t < 0.25 ? Math.sin((t / 0.25) * (Math.PI / 2)) : 1 - ((t - 0.25) / 0.75) ** 2;
      p.mesh.scale.setScalar(Math.max(0.001, s * p.size));
      if (t >= 1) this.group.remove(p.mesh);
    }
    this.puffs = this.puffs.filter((p) => p.age < p.life);
  }
}
