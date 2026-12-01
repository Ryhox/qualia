import type { Kind } from '../draw/drawnThings';
import { thumbnail } from '../draw/thumbnail';

export interface HotbarHandlers {
  onSelect(kind: Kind | null): void;
  onDiscard(kind: Kind): void;
  onNew(): void;
}

/** Your drawings, on the right edge: pick one up to put it into the world. */
export class Hotbar {
  private root = document.createElement('div');
  private slots = new Map<Kind, HTMLElement>();
  private list = document.createElement('div');
  selected: Kind | null = null;

  constructor(parent: HTMLElement, private on: HotbarHandlers) {
    this.root.className = 'qb';
    this.list.className = 'qb-list';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'qb-slot qb-add';
    add.textContent = '+';
    add.title = 'draw something new';
    add.ariaLabel = 'draw something new';
    add.addEventListener('click', () => on.onNew());
    this.root.append(this.list, add);
    // leave the keyboard with the text field
    this.root.addEventListener('pointerdown', (e) => e.preventDefault());
    parent.appendChild(this.root);
    // Escape lays it down again (before the text field swallows the key)
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.selected) this.select(null);
      },
      true,
    );
  }

  add(kind: Kind): void {
    const slot = document.createElement('div');
    slot.className = 'qb-slot';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'qb-pick';
    pick.title = [kind.drawing.name, ...kind.drawing.attributes].join(', ');
    pick.setAttribute('aria-pressed', 'false');
    const view = thumbnail(kind.drawing.strokes);
    const name = document.createElement('span');
    name.className = 'qb-name';
    name.textContent = kind.drawing.name;
    pick.append(view, name);
    pick.addEventListener('click', () => this.select(this.selected === kind ? null : kind));
    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'qb-drop';
    drop.textContent = '×';
    drop.title = 'throw this drawing away';
    drop.ariaLabel = `throw ${kind.drawing.name} away`;
    drop.addEventListener('click', () => {
      if (this.selected === kind) this.select(null);
      this.slots.delete(kind);
      slot.remove();
      this.on.onDiscard(kind);
    });
    slot.append(pick, drop);
    this.slots.set(kind, slot);
    this.list.append(slot);
    this.list.scrollTop = this.list.scrollHeight;
  }

  select(kind: Kind | null): void {
    this.selected = kind;
    for (const [k, slot] of this.slots) {
      slot.classList.toggle('on', k === kind);
      slot.querySelector('.qb-pick')!.setAttribute('aria-pressed', String(k === kind));
    }
    this.on.onSelect(kind);
  }
}
