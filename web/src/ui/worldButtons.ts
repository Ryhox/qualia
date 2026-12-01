import { PerspectiveCamera, Vector3 } from 'three';
import type { Girl } from '../character/girl';
import type { DrawnThings } from '../draw/drawnThings';
import type { Thing } from '../engine/things';
import { HoverButton, type HoverTarget } from './hoverButton';
import { screenRect } from './screenRect';

const svg = (paths: string) =>
  `<svg viewBox="0 0 32 32" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const CROSS = svg('<path d="M6 7 C 12 13, 19 19, 26 26 M26 6 C 20 13, 12 19, 6 26"/>');
const PENCIL = svg('<path d="M5 27 L7.5 19 L21 5.5 C 22.5 4, 28 9, 26.5 11 L13 24.5 Z M7.5 19 L13 24.5 M18.5 8 L24 13.5"/>');

/** Hover a drawn thing: a cross appears. Over the cross the thing turns red, a click makes it go poof. */
export function createRemoveButton(
  parent: HTMLElement,
  dom: HTMLElement,
  camera: PerspectiveCamera,
  drawn: DrawnThings,
  busy: () => boolean,
  onRemove: (thing: Thing) => void,
): HoverButton<Thing> {
  const top = new Vector3();
  return new HoverButton<Thing>(parent, dom, {
    className: 'qx-remove',
    icon: CROSS,
    label: (t) => `remove the ${t.name}`,
    busy,
    targets: (w, h) => {
      const out: Array<HoverTarget<Thing>> = [];
      for (const t of drawn.things) {
        top.copy(t.position).y += t.height;
        const rect = screenRect(camera, t.position, top, t.width / 2, 8, w, h);
        if (rect) out.push({ target: t, rect });
      }
      return out;
    },
    onArm: (t, on) => drawn.setDanger(t, on),
    onClick: onRemove,
  });
}

/** Hover her: a pencil appears, to draw her something to wear. */
export function createDressButton(
  parent: HTMLElement,
  dom: HTMLElement,
  camera: PerspectiveCamera,
  girl: Girl,
  busy: () => boolean,
  onDress: () => void,
): HoverButton<Girl> {
  return new HoverButton<Girl>(parent, dom, {
    className: 'qx-dress',
    icon: PENCIL,
    label: () => 'draw her something to wear',
    busy,
    targets: (w, h) => {
      const rect = screenRect(camera, girl.root.position, girl.head, 0.4, 4, w, h);
      return rect ? [{ target: girl, rect }] : [];
    },
    onClick: onDress,
  });
}
