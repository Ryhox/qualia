import { Group, MathUtils, Vector3 } from 'three';
import type { Thing } from '../engine/things';
import { worldState } from '../engine/worldState';
import { Animator } from './animator';
import type { Mind } from '../mind/mind';
import { Behavior, type Surroundings } from './behavior';
import type { CharacterModel } from './characterModel';
import { LookAt } from './lookAt';
import { Movement } from './movement';
import { Nav, type Obstacle } from './nav';
import { Wardrobe } from './wardrobe';

const SIGHT_RANGE = 6;

export interface GirlOptions {
  start: Vector3;
  /** What she walks around (may change while running). */
  obstacles: Obstacle[];
  /** Positions of things she may glance at while walking or standing around (may change). */
  sights: Vector3[];
  mind: Mind;
  world: Surroundings;
}

/**
 * Her: the model plus everything that moves it. The rest of the app uses
 * `root`, `head`, `update()`, `addressed()`, `move` and `behavior`.
 */
export class Girl {
  readonly root: Group;
  /** World position just above her head (speech bubble anchor). */
  readonly head = new Vector3();
  readonly anim: Animator;
  readonly move: Movement;
  readonly behavior: Behavior;
  readonly wardrobe: Wardrobe;
  private look: LookAt;
  private sights: Vector3[];
  private tilt = 0;
  private lids = 0;
  private nextBlink = 2;
  private blinkT = -1;
  private gaze: Vector3 | null = null;
  private gazeTimer = 2;
  private tmp = new Vector3();
  private focusPoint = new Vector3();

  constructor(private model: CharacterModel, o: GirlOptions) {
    this.root = model.root;
    this.sights = o.sights;
    this.anim = new Animator(model.root, model.clips);
    this.move = new Movement(o.start, new Nav(o.obstacles));
    this.behavior = new Behavior(this.anim, this.move, model.scale, () => worldState.isNight, o.mind, o.world);
    this.wardrobe = new Wardrobe(model.meshes, model.head);
    this.look = new LookAt(model.root, model.head);
    this.root.position.copy(this.move.position);
    this.headTop(this.head);
  }

  /** You said something: she turns to the camera. */
  addressed(camera: Vector3): void {
    this.behavior.addressed(camera.x, camera.z);
  }

  update(dt: number, camera: Vector3): void {
    this.behavior.update(dt);
    this.move.update(dt);
    this.tilt += ((this.behavior.grounded ? 1 : 0) - this.tilt) * (1 - Math.exp(-dt * 3));
    this.root.position.copy(this.move.position);
    this.move.orientation(this.root.quaternion, this.tilt);
    this.anim.update(dt);
    this.look.update(dt, this.lookTarget(dt, camera));
    this.updateEyes(dt);
    // the bubble glides after her head instead of bobbing with every step
    this.head.lerp(this.headTop(this.tmp), 1 - Math.exp(-dt * 12));
  }

  private headTop(out: Vector3): Vector3 {
    this.root.updateWorldMatrix(true, true);
    this.model.head.getWorldPosition(out);
    out.y += this.model.headTop * this.model.scale + 0.12;
    return out;
  }

  private lookTarget(dt: number, camera: Vector3): Vector3 | null {
    const b = this.behavior;
    if (b.asleep || b.pose === 'action' || b.pose === 'demo') return null;
    if (b.talking) return camera;
    if (b.pose === 'ask') return Math.sin(b.asked * 1.6) > -0.3 ? camera : this.atThing(b.focus);
    if (b.focus) return this.atThing(b.focus);
    this.gazeTimer -= dt;
    if (this.gazeTimer <= 0) {
      this.gazeTimer = MathUtils.randFloat(1.8, 4.5);
      this.gaze = this.pickSight();
    }
    return this.gaze;
  }

  private atThing(t: Thing | null): Vector3 | null {
    if (!t) return null;
    this.focusPoint.copy(t.position).y += Math.min(t.height * 0.6, 2.5);
    return this.focusPoint;
  }

  /** Something nearby and roughly in front of her, or nothing (look straight ahead). */
  private pickSight(): Vector3 | null {
    if (Math.random() < 0.35) return null;
    const p = this.move.position;
    const near = this.sights.filter((s) => {
      const dx = s.x - p.x;
      const dz = s.z - p.z;
      const a = Math.atan2(dx, dz) - this.move.heading;
      return Math.hypot(dx, dz) < SIGHT_RANGE && Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 1.3;
    });
    const s = near[Math.floor(Math.random() * near.length)];
    return s ? new Vector3(s.x, s.y + 0.25, s.z) : null;
  }

  private updateEyes(dt: number): void {
    const asleep = this.behavior.asleep;
    if (!asleep) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) {
        this.nextBlink = MathUtils.randFloat(2, 5.5);
        this.blinkT = 0;
      }
    }
    if (this.blinkT >= 0) {
      this.blinkT += dt / 0.18;
      if (this.blinkT >= 1) this.blinkT = -1;
    }
    // slow when falling asleep or waking up, quick for a blink
    this.lids += ((asleep ? 1 : 0) - this.lids) * (1 - Math.exp(-dt * 3));
    const blink = this.blinkT >= 0 ? Math.sin(this.blinkT * Math.PI) : 0;
    this.model.blink.value = Math.max(this.lids, blink);
  }
}
