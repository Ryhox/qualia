import { PerspectiveCamera, Vector3 } from 'three';

/**
 * Her speech: handwritten text above her head, no bubble frame, a small curved
 * stroke pointing down to her (like the reference). Follows a 3D anchor,
 * types out letter by letter and fades away after a while.
 */
export class SpeechBubble {
  private el: HTMLDivElement;
  private textEl: HTMLDivElement;
  private full = '';
  private shown = 0;
  private acc = 0;
  private hold = 0;
  private visible = false;
  private tmp = new Vector3();

  constructor(parent: HTMLElement, readonly anchor: Vector3) {
    this.el = document.createElement('div');
    this.el.className = 'qi-bubble';
    this.textEl = document.createElement('div');
    this.el.appendChild(this.textEl);
    this.el.insertAdjacentHTML(
      'beforeend',
      `<svg width="22" height="34" viewBox="0 0 22 34"><path d="M15 2 C 17 14, 12 24, 5 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
    );
    parent.appendChild(this.el);
  }

  say(text: string): void {
    this.full = text;
    this.shown = 0;
    this.acc = 0;
    this.hold = 4.5 + text.length * 0.06;
    this.textEl.textContent = '';
    this.visible = true;
    this.el.classList.add('show');
  }

  update(dt: number, camera: PerspectiveCamera, width: number, height: number): void {
    if (this.visible) {
      if (this.shown < this.full.length) {
        this.acc += dt * 32;
        const n = Math.min(this.full.length, Math.floor(this.acc));
        if (n !== this.shown) {
          this.shown = n;
          this.textEl.textContent = this.full.slice(0, n);
        }
      } else {
        this.hold -= dt;
        if (this.hold <= 0) {
          this.visible = false;
          this.el.classList.remove('show');
        }
      }
    }
    const p = this.tmp.copy(this.anchor).project(camera);
    const behind = p.z > 1;
    const x = (p.x * 0.5 + 0.5) * width;
    const y = (-p.y * 0.5 + 0.5) * height;
    this.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    this.el.style.visibility = behind ? 'hidden' : 'visible';
  }
}
