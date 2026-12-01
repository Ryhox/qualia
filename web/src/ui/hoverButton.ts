import type { ScreenRect } from './screenRect';

/** How long the button stays once the cursor has left its target (seconds). */
const GRACE = 0.35;
const GRACE_TOUCH = 3;

export interface HoverTarget<T> {
  target: T;
  rect: ScreenRect;
}

export interface HoverButtonOptions<T> {
  className: string;
  /** Markup of the icon. */
  icon: string;
  label(target: T): string;
  /** Everything that can be hovered right now, with its box on screen. */
  targets(width: number, height: number): Array<HoverTarget<T>>;
  /** True while something else owns the cursor. */
  busy(): boolean;
  onArm?(target: T, on: boolean): void;
  onClick(target: T): void;
}

/** A small round button that appears at the corner of whatever the cursor is over in the world. */
export class HoverButton<T> {
  private button = document.createElement('button');
  private target: T | null = null;
  private armed = false;
  private pointer = { x: 0, y: 0, over: false, down: false, touch: false };
  private left = 0;

  constructor(parent: HTMLElement, private dom: HTMLElement, private o: HoverButtonOptions<T>) {
    this.button.type = 'button';
    this.button.className = `qx ${o.className}`;
    this.button.innerHTML = o.icon;
    parent.appendChild(this.button);

    const track = (e: PointerEvent, over: boolean) => {
      Object.assign(this.pointer, { x: e.clientX, y: e.clientY, over, down: e.buttons !== 0, touch: e.pointerType === 'touch' });
    };
    for (const type of ['pointermove', 'pointerdown', 'pointerup'] as const) dom.addEventListener(type, (e) => track(e, true));
    dom.addEventListener('pointerleave', (e) => track(e, false));

    this.button.addEventListener('pointerdown', (e) => e.preventDefault());
    this.button.addEventListener('pointerenter', () => this.arm(true));
    this.button.addEventListener('pointerleave', () => this.arm(false));
    this.button.addEventListener('click', () => {
      const t = this.target;
      if (t === null) return;
      this.show(null);
      o.onClick(t);
    });
  }

  update(dt: number, width: number, height: number): void {
    if (this.o.busy()) {
      this.show(null);
      return;
    }
    const targets = this.o.targets(width, height);
    if (!this.armed && !this.pointer.down) {
      const found = this.pointer.over ? this.pick(targets) : null;
      if (found !== null) {
        this.show(found);
        this.left = this.pointer.touch ? GRACE_TOUCH : GRACE;
      } else {
        this.left -= dt;
        if (this.left <= 0) this.show(null);
      }
    }
    if (this.target === null) return;
    const r = targets.find((t) => t.target === this.target)?.rect;
    if (!r) {
      this.show(null);
      return;
    }
    const x = Math.min(width - 24, Math.max(24, r.x1 - 4));
    const y = Math.min(height - 24, Math.max(24, r.y0 + 4));
    this.button.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
  }

  private show(target: T | null): void {
    if (this.target === target) return;
    if (this.armed) this.arm(false);
    this.target = target;
    this.button.classList.toggle('show', target !== null);
    this.button.title = this.button.ariaLabel = target === null ? '' : this.o.label(target);
  }

  private arm(on: boolean): void {
    this.armed = on && this.target !== null;
    if (this.target !== null) this.o.onArm?.(this.target, this.armed);
    this.left = GRACE;
  }

  /** The nearest target under the cursor. */
  private pick(targets: Array<HoverTarget<T>>): T | null {
    const box = this.dom.getBoundingClientRect();
    const px = this.pointer.x - box.left;
    const py = this.pointer.y - box.top;
    let best: HoverTarget<T> | null = null;
    for (const t of targets) {
      const r = t.rect;
      if (px < r.x0 || px > r.x1 || py < r.y0 || py > r.y1) continue;
      if (!best || r.depth < best.rect.depth) best = t;
    }
    return best ? best.target : null;
  }
}
