/**
 * A small hand-drawn clock in the top-left corner: the time in handwriting,
 * the part of the day, and a little sky dial — the sun and the moon sit
 * opposite each other on a circle and whatever is below the horizon line is
 * hidden, so the sun rises on the left, sets on the right and the moon follows.
 * Drag the sun or the moon along the dial to change the time of day (drag it
 * past the horizon and it sets while the other one rises).
 * At night it switches the whole UI to pale ink so it stays readable.
 */
const W = 132;
const H = 62;
const CX = W / 2;
const CY = 54;
const R = 46;

const SUN = `
  <g class="qh-body qh-sun">
    <circle class="qh-hit" r="15" />
    <g class="qh-rays">${Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2;
      const x1 = Math.cos(a) * 9.5;
      const y1 = Math.sin(a) * 9.5;
      const x2 = Math.cos(a) * 13;
      const y2 = Math.sin(a) * 13;
      return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" />`;
    }).join('')}</g>
    <circle class="qh-disc" r="6.5" />
  </g>`;

const MOON = `
  <g class="qh-body qh-moon">
    <circle class="qh-hit" r="15" />
    <path d="M 3.5 -7.2 A 8 8 0 1 0 3.5 7.2 A 6.2 6.2 0 1 1 3.5 -7.2 Z" />
    <circle class="qh-star" cx="11" cy="-8" r="1.1" />
    <circle class="qh-star" cx="14" cy="2" r="0.8" />
  </g>`;

function phaseName(hour: number): string {
  if (hour < 5) return 'night';
  if (hour < 7) return 'sunrise';
  if (hour < 11) return 'morning';
  if (hour < 14) return 'midday';
  if (hour < 17) return 'afternoon';
  if (hour < 19) return 'sunset';
  if (hour < 20) return 'dusk';
  return 'night';
}

/** Angle of the sun on the dial (radians, 0 = right horizon, π = left horizon). */
const sunAngle = (t: number) => Math.PI * (1.5 - 2 * t);
/** Time of day for a sun angle. */
const timeFor = (sunA: number) => ((((1.5 - sunA / Math.PI) / 2) % 1) + 1) % 1;

export class TimeHud {
  private root: HTMLDivElement;
  private time: HTMLDivElement;
  private phase: HTMLDivElement;
  private svg: SVGSVGElement;
  private sun: SVGGElement;
  private moon: SVGGElement;
  private rays: SVGGElement;
  private lastLabel = '';
  private drag: 'sun' | 'moon' | null = null;

  constructor(parent: HTMLElement, private onSet: (t: number) => void) {
    this.root = document.createElement('div');
    this.root.className = 'qi-hud';
    this.root.innerHTML = `
      <svg class="qh-arc" width="${W}" height="${H + 16}" viewBox="0 0 ${W} ${H + 16}">
        <defs>
          <clipPath id="qh-above"><rect x="-20" y="-30" width="${W + 40}" height="${CY + 30}" /></clipPath>
        </defs>
        <path class="qh-path" d="M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}" />
        <line class="qh-horizon" x1="4" y1="${CY}" x2="${W - 4}" y2="${CY}" />
        <g clip-path="url(#qh-above)">${SUN}${MOON}</g>
      </svg>
      <div class="qh-text">
        <div class="qh-time">--:--</div>
        <div class="qh-phase"></div>
      </div>`;
    parent.appendChild(this.root);
    this.time = this.root.querySelector('.qh-time')!;
    this.phase = this.root.querySelector('.qh-phase')!;
    this.svg = this.root.querySelector('svg')!;
    this.sun = this.root.querySelector('.qh-sun')!;
    this.moon = this.root.querySelector('.qh-moon')!;
    this.rays = this.root.querySelector('.qh-rays')!;

    const start = (which: 'sun' | 'moon') => (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.drag = which;
      this.root.classList.add('qh-dragging');
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      this.move(e);
    };
    for (const [el, which] of [[this.sun, 'sun'], [this.moon, 'moon']] as const) {
      el.addEventListener('pointerdown', start(which));
      el.addEventListener('pointermove', (e) => this.drag && this.move(e));
      const end = () => {
        this.drag = null;
        this.root.classList.remove('qh-dragging');
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    }
  }

  private move(e: PointerEvent): void {
    const r = this.svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const y = ((e.clientY - r.top) / r.height) * (H + 16);
    const a = Math.atan2(CY - y, x - CX);
    const sunA = this.drag === 'moon' ? a - Math.PI : a;
    this.onSet(timeFor(sunA));
  }

  /** t: 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. */
  update(t: number, elapsed: number): void {
    const a = sunAngle(t);
    const place = (el: SVGGElement, ang: number) =>
      el.setAttribute('transform', `translate(${(CX + Math.cos(ang) * R).toFixed(2)} ${(CY - Math.sin(ang) * R).toFixed(2)})`);
    place(this.sun, a);
    place(this.moon, a + Math.PI);
    this.rays.setAttribute('transform', `rotate(${((elapsed * 6) % 360).toFixed(1)})`);

    const h = Math.floor(t * 24);
    const m = Math.floor((t * 24 - h) * 60);
    const label = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    if (label !== this.lastLabel) {
      this.lastLabel = label;
      this.time.textContent = label;
      this.phase.textContent = phaseName(h);
      // pale ink at night (the sky is dark then)
      this.root.parentElement?.classList.toggle('qi-night', t < 0.22 || t > 0.79);
    }
  }
}
