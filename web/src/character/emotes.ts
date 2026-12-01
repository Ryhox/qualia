import { Group, Mesh, Vector3 } from 'three';
import { createDrawnSprite, type DrawnSprite } from '../draw/drawnSprite';
import { EMOTE_ART, type EmoteKind } from '../draw/emoteArt';

/** How a picture moves: floats up, falls, bursts outward, or pops up beside her head and stays. */
type Motion = 'rise' | 'fall' | 'burst' | 'pop';

interface Style {
  motion: Motion;
  /** Metres. */
  size: number;
  /** Seconds. */
  life: number;
}

const STYLE: Record<EmoteKind, Style> = {
  heart: { motion: 'rise', size: 0.3, life: 2.2 },
  sparkle: { motion: 'burst', size: 0.2, life: 1.1 },
  yummy: { motion: 'pop', size: 0.46, life: 2.4 },
  yuck: { motion: 'pop', size: 0.46, life: 2.4 },
  gloom: { motion: 'pop', size: 0.44, life: 2.2 },
  grin: { motion: 'pop', size: 0.46, life: 2.6 },
  laugh: { motion: 'pop', size: 0.46, life: 2.6 },
  proud: { motion: 'pop', size: 0.46, life: 2.6 },
  shy: { motion: 'pop', size: 0.46, life: 2.6 },
  pout: { motion: 'pop', size: 0.46, life: 2.6 },
  sad: { motion: 'pop', size: 0.46, life: 2.6 },
  angry: { motion: 'pop', size: 0.46, life: 2.6 },
  ouch: { motion: 'burst', size: 0.26, life: 0.9 },
  sweat: { motion: 'fall', size: 0.17, life: 0.9 },
  question: { motion: 'pop', size: 0.4, life: 1.9 },
  surprise: { motion: 'pop', size: 0.4, life: 1.4 },
  drop: { motion: 'fall', size: 0.15, life: 0.8 },
  snow: { motion: 'rise', size: 0.17, life: 1.8 },
  steam: { motion: 'rise', size: 0.24, life: 1.3 },
  sleep: { motion: 'rise', size: 0.24, life: 2.8 },
};

interface Live {
  mesh: Mesh;
  style: Style;
  age: number;
  /** Seconds until it appears. */
  wait: number;
  /** Offset from her head: along the screen, up. */
  side: number;
  up: number;
  velocitySide: number;
  velocityUp: number;
  phase: number;
}

/** Middle of her head below the bubble anchor (metres). */
const HEAD_DOWN = 0.42;
const MAX = 40;
/** Pixels of one boil frame: they are small. */
const RESOLUTION = 160;

/** Drawn pictures that show round her head what she feels. Only shows; decides nothing. */
export class Emotes {
  readonly group = new Group();
  private sprites = new Map<EmoteKind, DrawnSprite>();
  private live: Live[] = [];
  private right = new Vector3();

  /** `head`: world position just above her head. */
  constructor(private head: Vector3) {}

  show(kind: EmoteKind, count = 1): void {
    const style = STYLE[kind];
    for (let i = 0; i < count && this.live.length < MAX; i++) {
      const mesh = this.sprite(kind).create();
      mesh.castShadow = false;
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      const wait = style.motion === 'burst' ? 0 : i * 0.22;
      this.live.push({ mesh, style, age: 0, wait, phase: Math.random() * 6.28, ...this.start(style.motion, i, count) });
    }
  }

  update(dt: number, camera: Vector3): void {
    this.right.set(camera.z - this.head.z, 0, this.head.x - camera.x).normalize();
    for (const e of this.live) {
      e.wait -= dt;
      if (e.wait > 0) continue;
      e.age += dt;
      e.side += e.velocitySide * dt;
      e.up += e.velocityUp * dt;
      if (e.style.motion === 'fall') e.velocityUp -= 2.2 * dt;
      if (e.style.motion === 'burst') {
        e.velocitySide *= Math.exp(-dt * 3.5);
        e.velocityUp *= Math.exp(-dt * 3.5);
      }
      const sway = e.style.motion === 'rise' ? Math.sin(e.age * 2.6 + e.phase) * 0.06 : 0;
      const bob = e.style.motion === 'pop' ? Math.sin(e.age * 5) * 0.015 : 0;
      e.mesh.position.copy(this.head).addScaledVector(this.right, e.side + sway);
      e.mesh.position.y += e.up + bob - HEAD_DOWN - e.style.size / 2;
      e.mesh.scale.setScalar(this.scale(Math.min(1, e.age / e.style.life)));
      e.mesh.visible = true;
      if (e.age >= e.style.life) this.group.remove(e.mesh);
    }
    this.live = this.live.filter((e) => e.age < e.style.life);
  }

  /** Springs up, stays, shrinks away. */
  private scale(t: number): number {
    if (t < 0.14) {
      const u = t / 0.14 - 1;
      return Math.max(0.001, 1 + 2.7 * u * u * u + 1.7 * u * u);
    }
    return t < 0.78 ? 1 : Math.max(0.001, 1 - ((t - 0.78) / 0.22) ** 2);
  }

  private start(motion: Motion, i: number, count: number): Pick<Live, 'side' | 'up' | 'velocitySide' | 'velocityUp'> {
    const left = i % 2 ? -1 : 1;
    const r = Math.random();
    switch (motion) {
      case 'rise':
        return { side: left * (0.38 + r * 0.22), up: Math.random() * 0.2 - 0.05, velocitySide: left * 0.06, velocityUp: 0.34 + r * 0.12 };
      case 'fall':
        return { side: left * (0.36 + r * 0.16), up: 0.12 + r * 0.2, velocitySide: left * 0.25, velocityUp: 0.35 };
      case 'burst': {
        const a = ((i + 0.5 * r) / count) * Math.PI * 2;
        return { side: Math.cos(a) * 0.35, up: Math.sin(a) * 0.35, velocitySide: Math.cos(a) * 1.3, velocityUp: Math.sin(a) * 1.3 };
      }
      case 'pop':
        return { side: 0.68, up: 0.2, velocitySide: 0, velocityUp: 0 };
    }
  }

  private sprite(kind: EmoteKind): DrawnSprite {
    let s = this.sprites.get(kind);
    if (!s) {
      s = createDrawnSprite(EMOTE_ART[kind](), STYLE[kind].size, RESOLUTION)!;
      this.sprites.set(kind, s);
    }
    return s;
  }
}
