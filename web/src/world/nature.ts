import { Vector3 } from 'three';
import type { Thing } from '../engine/things';
import type { PropKind, PropRegistry } from '../props/registry';
import { heightAt, POND } from './terrainShape';

/**
 * What was on the island before you came, as things she can notice, touch and
 * ask about. She does not know any of it either. `look` is in the same terms as
 * for drawings (see draw/look.ts).
 */
interface Nature {
  attributes: string[];
  look: number[];
  width: number;
  height: number;
}

const NATURE: Record<PropKind | 'water', Nature> = {
  tree: { attributes: [], look: [-0.2, 0.1, -0.4, 0.2, 0.5, -0.4, 0.9, -0.5], width: 3, height: 4 },
  stone: { attributes: ['cold'], look: [0.3, 0.3, 0.3, -0.5, 0.8, 0.3, -0.5, -0.7], width: 1, height: 0.6 },
  flower: { attributes: ['soft', 'smells nice'], look: [0.4, 0.3, 0.2, 0.5, -0.2, -0.3, -0.7, -0.3], width: 0.3, height: 0.4 },
  water: { attributes: ['wet', 'cold'], look: [-0.1, 0.2, 0.5, -0.4, 1, 0.9, 0.7, -1], width: 6, height: 0.1 },
};

/** One flower stands for its whole patch. */
const PATCH = 2.5;

function thing(id: number, kind: string, name: PropKind | 'water', position: Vector3, radius: number): Thing {
  const n = NATURE[name];
  return { id, kind, name, attributes: n.attributes, look: n.look, position, radius, width: n.width, height: n.height, bites: 0 };
}

export function naturalThings(props: PropRegistry): Thing[] {
  const out: Thing[] = [];
  const feet = props.footprints();
  props.items.forEach((item, i) => {
    const p = item.object.position;
    const kind = `nature ${item.kind}`;
    if (item.kind === 'flower' && out.some((t) => t.kind === kind && t.position.distanceTo(p) < PATCH)) return;
    out.push(thing(-1 - out.length, kind, item.kind, p.clone(), feet[i].r));
  });
  // as close to the water as she can get
  const pond = new Vector3(POND.x, heightAt(POND.x + POND.r, POND.z), POND.z);
  out.push(thing(-1 - out.length, 'nature water', 'water', pond, POND.r + 0.4));
  return out;
}
