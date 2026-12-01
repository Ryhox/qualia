import { Group, Mesh, Vector3 } from 'three';
import type { Obstacle } from '../character/nav';
import { BITES, type Thing } from '../engine/things';
import { worldState } from '../engine/worldState';
import { heightAt } from '../world/terrainShape';
import { createDrawnSprite, type DrawnSprite } from './drawnSprite';
import { lookOf } from './look';
import { Poof } from './poof';
import type { Stroke } from './strokes';

/** What the drawing sheet hands over. */
export interface Drawing {
  name: string;
  attributes: string[];
  strokes: Stroke[];
  /** Height of the full sheet in metres. */
  size: number;
}

/** A drawing you made: lies in the hotbar, can stand in the world any number of times. */
export interface Kind {
  id: number;
  drawing: Drawing;
  sprite: DrawnSprite;
  look: number[];
  inBar: boolean;
}

interface Entry {
  thing: Thing;
  kind: Kind;
  mesh: Mesh;
  obstacle: Obstacle;
  /** 0..1 while it pops up. */
  age: number;
  /** Shown size: smaller after every bite. */
  bitten: number;
  /** Seconds until a bite has grown back. */
  regrow: number;
}

interface Saved {
  kinds: Array<Drawing & { id: number; inBar: boolean }>;
  placed: Array<{ kind: number; x: number; z: number }>;
}

const STORE_KEY = 'qualia.drawings';
/** Seconds a removed thing needs to shrink away inside its poof. */
const VANISH = 0.16;
/** Seconds until something bitten into has grown back by one bite. */
const REGROW = 45;

/** Grow with a little overshoot. */
function pop(t: number): number {
  const u = Math.min(1, t) - 1;
  return Math.max(0.001, 1 + 2.7 * u * u * u + 1.7 * u * u);
}

/** Everything you have drawn, in the hotbar and in the world; kept in the browser across reloads. */
export class DrawnThings {
  readonly group = new Group();
  private kindList: Kind[] = [];
  private entries: Entry[] = [];
  /** Removed, but still shrinking away. */
  private vanishing: Array<{ entry: Entry; left: number }> = [];
  private poof = new Poof();
  private nextThing = 1;
  private nextKind = 1;

  /** `obstacles` and `sights` are shared with her; things are added to and taken out of them. */
  constructor(private obstacles: Obstacle[], private sights: Vector3[]) {
    this.group.add(this.poof.group);
  }

  get things(): Thing[] {
    return this.entries.map((e) => e.thing);
  }

  /** What lies in the hotbar. */
  get bar(): Kind[] {
    return this.kindList.filter((k) => k.inBar);
  }

  /** How much room one of this kind needs on the ground. */
  static radiusOf(kind: Kind): number {
    return Math.min(0.9, Math.max(0.12, kind.sprite.width * 0.3));
  }

  // ------------------------------------------------------------ hotbar

  addKind(drawing: Drawing): Kind | null {
    const sprite = createDrawnSprite(drawing.strokes, drawing.size);
    if (!sprite) return null;
    const kind: Kind = { id: this.nextKind++, drawing, sprite, look: lookOf(drawing.strokes, drawing.size), inBar: true };
    this.kindList.push(kind);
    this.save();
    return kind;
  }

  /** Take it out of the hotbar (copies in the world stay). */
  discard(kind: Kind): void {
    kind.inBar = false;
    this.dropUnused(kind);
    this.save();
  }

  // ------------------------------------------------------------ world

  place(kind: Kind, x: number, z: number): Thing {
    const thing = this.put(kind, x, z, 0);
    this.save();
    worldState.emit('object_added', { id: thing.id, kind: 'drawn', name: thing.name, x, z });
    return thing;
  }

  /** The newest thing with this name. */
  find(name: string): Thing | null {
    const i = this.entries.map((e) => e.thing.name).lastIndexOf(name.trim().toLowerCase());
    return i < 0 ? null : this.entries[i].thing;
  }

  /** Colour it red: about to be removed. */
  setDanger(thing: Thing, on: boolean): void {
    const e = this.entries.find((k) => k.thing === thing);
    if (e) e.kind.sprite.setDanger(e.mesh, on);
  }

  /** Poof. */
  remove(thing: Thing): void {
    const i = this.entries.findIndex((k) => k.thing === thing);
    if (i < 0) return;
    const [e] = this.entries.splice(i, 1);
    this.vanishing.push({ entry: e, left: VANISH });
    e.kind.sprite.setDanger(e.mesh, true);
    this.poof.burst(thing.position, thing.width, thing.height);
    this.obstacles.splice(this.obstacles.indexOf(e.obstacle), 1);
    this.sights.splice(this.sights.indexOf(e.thing.position), 1);
    this.save();
    worldState.emit('object_removed', { id: thing.id, thing: thing.kind, name: thing.name });
  }

  /** She keeps this much further away from it (metres). */
  setRespect(thing: Thing, metres: number): void {
    const e = this.entries.find((k) => k.thing === thing);
    if (e) e.obstacle.r = thing.radius + metres;
  }

  /** She ate from it: smaller for a while. */
  bite(thing: Thing): void {
    const e = this.entries.find((k) => k.thing === thing);
    if (!e) return;
    thing.bites = Math.max(0, thing.bites - 1);
    e.regrow = REGROW;
  }

  update(dt: number): void {
    for (const e of this.entries) {
      e.age = Math.min(1, e.age + dt / 0.5);
      if (e.thing.bites < BITES) {
        e.regrow -= dt;
        if (e.regrow <= 0) {
          e.thing.bites++;
          e.regrow = REGROW;
        }
      }
      e.bitten += (0.4 + (0.6 * e.thing.bites) / BITES - e.bitten) * (1 - Math.exp(-dt * 9));
      e.mesh.scale.setScalar(pop(e.age) * e.bitten);
    }
    for (const v of this.vanishing) {
      v.left -= dt;
      const t = Math.max(0.001, v.left / VANISH);
      v.entry.mesh.scale.set(1.25 - 0.25 * t, t, 1.25 - 0.25 * t);
      if (v.left > 0) continue;
      this.group.remove(v.entry.mesh);
      this.dropUnused(v.entry.kind);
    }
    this.vanishing = this.vanishing.filter((v) => v.left > 0);
    this.poof.update(dt);
  }

  /** Bring back what was drawn earlier. */
  restore(): void {
    let saved: Partial<Saved> | null = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Partial<Saved> | null;
    } catch {
      return; // no storage, or unreadable: start without
    }
    if (!saved || !Array.isArray(saved.kinds) || !Array.isArray(saved.placed)) return;
    const byId = new Map<number, Kind>();
    for (const { id, inBar, name, attributes, strokes, size } of saved.kinds) {
      const drawing: Drawing = { name, attributes, strokes, size };
      if (!Array.isArray(drawing.strokes) || !Array.isArray(drawing.attributes)) continue;
      const sprite = createDrawnSprite(drawing.strokes, drawing.size);
      if (!sprite) continue;
      const kind: Kind = { id, drawing, sprite, look: lookOf(strokes, size), inBar };
      this.kindList.push(kind);
      byId.set(id, kind);
      this.nextKind = Math.max(this.nextKind, id + 1);
    }
    for (const p of saved.placed) {
      const kind = byId.get(p.kind);
      if (kind) this.put(kind, p.x, p.z, 1);
    }
  }

  private put(kind: Kind, x: number, z: number, age: number): Thing {
    const position = new Vector3(x, heightAt(x, z), z);
    const thing: Thing = {
      id: this.nextThing++,
      kind: `${kind.id} ${kind.drawing.name} ${kind.drawing.strokes.length}`,
      name: kind.drawing.name,
      attributes: kind.drawing.attributes,
      position,
      radius: DrawnThings.radiusOf(kind),
      width: kind.sprite.width,
      height: kind.sprite.height,
      look: kind.look,
      bites: BITES,
    };
    const mesh = kind.sprite.create();
    mesh.position.copy(position).y -= 0.02;
    mesh.scale.setScalar(pop(age));
    this.group.add(mesh);
    const obstacle = { x, z, r: thing.radius };
    this.obstacles.push(obstacle);
    this.sights.push(position);
    this.entries.push({ thing, kind, mesh, obstacle, age, bitten: 1, regrow: 0 });
    return thing;
  }

  private dropUnused(kind: Kind): void {
    if (kind.inBar || this.entries.some((e) => e.kind === kind)) return;
    if (this.vanishing.some((v) => v.entry.kind === kind && v.left > 0)) return; // still on screen
    const i = this.kindList.indexOf(kind);
    if (i < 0) return;
    this.kindList.splice(i, 1);
    kind.sprite.dispose();
    this.save();
  }

  private save(): void {
    const out: Saved = {
      kinds: this.kindList.map((k) => ({ id: k.id, inBar: k.inBar, ...k.drawing })),
      placed: this.entries.map((e) => ({ kind: e.kind.id, x: e.thing.position.x, z: e.thing.position.z })),
    };
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(out));
    } catch (err) {
      console.warn('could not save the drawings', err);
    }
  }
}
