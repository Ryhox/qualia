import { PerspectiveCamera, Vector3 } from 'three';

/**
 * Her speech: handwritten text above her head, no bubble frame, a small curved
 * stroke pointing down to her (like the reference). Follows a 3D anchor,
 * types out letter by letter and fades away after a while.
 */
const LETTERS = 32;

export class SpeechBubble {
  private el: HTMLDivElement;
  private textEl: HTMLDivElement;
  private full = '';
  private shown = 0;
  private acc = 0;
  private hold = 0;
  private visible = false;
  /** More is coming. */
  private open = false;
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
    this.begin();
    this.grow(text);
    this.finish();
  }

  /** She starts to speak: the old text goes. */
  begin(): void {
    this.full = '';
    this.shown = 0;
    this.acc = 0;
    this.open = true;
    this.textEl.textContent = '';
  }

  /** All of the text so far. */
  grow(text: string): void {
    if (!text) return;
    this.full = text;
    this.visible = true;
    this.el.classList.add('show');
  }

  /** That was all. */
  finish(): void {
    this.open = false;
    this.hold = 4.5 + this.full.length * 0.06;
    if (!this.full) this.hide();
  }

  update(dt: number, camera: PerspectiveCamera, width: number, height: number): void {
    if (this.visible) {
      if (this.shown < this.full.length) {
        // waiting for words must not make the next ones appear all at once
        this.acc = Math.min(this.acc + dt * LETTERS, this.full.length);
        const n = Math.floor(this.acc);
        if (n !== this.shown) {
          this.shown = n;
          this.textEl.textContent = this.full.slice(0, n);
        }
      } else if (!this.open) {
        this.hold -= dt;
        if (this.hold <= 0) this.hide();
      }
    }
    const p = this.tmp.copy(this.anchor).project(camera);
    const behind = p.z > 1;
    const x = (p.x * 0.5 + 0.5) * width;
    const y = (-p.y * 0.5 + 0.5) * height;
    this.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    this.el.style.visibility = behind ? 'hidden' : 'visible';
  }

  private hide(): void {
    this.visible = false;
    this.el.classList.remove('show');
  }
}
