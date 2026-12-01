import { Group, Object3D } from 'three';
import type { Models } from './assets';
import { heightAt } from '../world/terrainShape';
import { FORD_TOP, fordStones } from '../world/fords';
import type { Placement } from '../world/layout';
import { worldState } from '../engine/worldState';

/**
 * Object registry: holds every object standing in the world (trees, stones,
 * flowers). The premade map is placed through `place()`; the world engine
 * (Phase 2) uses the same registry to know what is where.
 */
export type PropKind = 'tree' | 'stone' | 'flower';

export interface WorldObject {
  id: number;
  kind: PropKind;
  variant: string;
  object: Object3D;
}

export class PropRegistry {
  readonly group = new Group();
  readonly items: WorldObject[] = [];
  private nextId = 1;

  constructor(private models: Models) {}

  place(kind: PropKind, p: Placement): WorldObject | null {
    const src = kind === 'tree' ? this.models.trees.get(p.variant) : kind === 'stone' ? this.models.stones.get(p.variant) : this.models.flowers.get(p.variant);
    if (!src) {
      console.warn(`unknown ${kind} "${p.variant}"`);
      return null;
    }
    const h = heightAt(p.x, p.z);
    if (h < 0.05) console.warn(`${kind} ${p.variant} at ${p.x}, ${p.z} stands in water`);
    const obj = src.clone(true);
    obj.position.set(p.x, h - (kind === 'flower' ? 0.01 : 0.03), p.z);
    obj.rotation.y = (p.rot * Math.PI) / 180;
    obj.scale.setScalar(p.scale);
    this.group.add(obj);
    const item: WorldObject = { id: this.nextId++, kind, variant: p.variant, object: obj };
    this.items.push(item);
    worldState.emit('object_added', { id: item.id, kind, variant: p.variant, x: p.x, z: p.z });
    return item;
  }

  /** Stepping stones through the streams (scenery: nothing to walk around). */
  placeFords(): void {
    const src = this.models.stones.get('stone_flat');
    if (!src) return;
    for (const s of fordStones()) {
      const obj = src.clone(true);
      // stone_flat is 0.34 high: sunk so that only its flat top looks out of the water
      obj.scale.set(s.scale, 1.15, s.scale);
      obj.position.set(s.x, FORD_TOP + 0.02 - 0.34 * 1.15, s.z);
      obj.rotation.y = s.rot;
      this.group.add(obj);
    }
  }

  /** Footprints for other systems (grass density, walking around obstacles). */
  footprints(): Array<{ x: number; z: number; r: number; kind: PropKind }> {
    return this.items.map((i) => ({
      x: i.object.position.x,
      z: i.object.position.z,
      r: i.kind === 'tree' ? 0.6 * i.object.scale.x : i.kind === 'stone' ? 0.55 * i.object.scale.x : 0.1,
      kind: i.kind,
    }));
  }
}
