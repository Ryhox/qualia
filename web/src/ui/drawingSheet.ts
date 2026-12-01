import type { WearDrawing, WearPlace, Worn } from '../character/wardrobe';
import { READY_MADE } from '../character/readyMade';
import { pour } from '../draw/bucket';
import type { Drawing } from '../draw/drawnThings';
import { BOIL_FPS, BOIL_FRAMES, boundsOf, drawStrokes, SHEET, type Stroke, type Tool } from '../draw/strokes';
import { thumbnail } from '../draw/thumbnail';
import { ATTRIBUTES } from '../engine/things';

/**
 * The drawing sheet (`/spawn`): a piece of paper over the world. Draw something,
 * name it, say what it is like; it goes into the hotbar. The lines already live
 * while you draw them — and the paper's edge and the writing with them.
 * The same sheet, with her head on it, is for drawing her something to wear.
 */
const COLORS = [
  '#3a3a46', '#7b6a60', '#fbfaf5', '#f2d36b',
  '#f2a58e', '#d9757b', '#f4c7dc', '#b9a7da',
  '#8fa6d8', '#9fd0d6', '#a3b882', '#6f8f7b',
];
const WIDTHS = [4, 9, 20];
const SIZES: Array<[string, number]> = [['tiny', 0.6], ['small', 1.1], ['big', 2.2], ['huge', 4.5]];
/** Tool, what it is called, and its icon (drawn in a 32x32 box). */
const TOOLS: Array<[Tool, string, string]> = [
  ['line', 'line', '<path d="M6 26 L8 19 L22 5 C 23 4, 27 8, 26 9.5 L12.5 23.5 Z M8 19 L12.5 23.5 M19.5 7.5 L24 12"/><path d="M4 29 C 9 27.5, 12 30, 17 28.5"/>'],
  ['fill', 'filled shape', '<path fill="currentColor" fill-opacity="0.85" d="M16 4 C 22 3, 24 8, 27 12 C 30 17, 26 20, 25 24 C 22 30, 15 27, 11 27 C 5 27, 3 22, 5 17 C 4 11, 9 5, 16 4 Z"/>'],
  ['bucket', 'paint bucket', '<path d="M5 15 L15 5 L26 16 C 22 20, 18 24, 15 27 C 13 28, 11 27, 10 26 L5 20 C 4 18, 4 16, 5 15 Z M6 17 L24 17"/><path fill="currentColor" d="M28 20 C 30 24, 30 27, 28 28 C 26 28, 25.5 25, 28 20 Z"/>'],
  ['erase', 'rubber', '<path d="M4 20 L16 6 C 17 5, 19 5, 20 6 L27 12 C 28 13, 28 15, 27 16 L17 27 L10 27 L4.5 22.5 C 4 22, 3.5 21, 4 20 Z M10 13 L21.5 22.5 M14 27.5 L28 27.5"/>'],
];
const UNDO = '<path d="M12 6 L5 13 L12 20 M5.5 13 C 13 12, 26 11, 26 20 C 26 25, 21 27, 15 26.5"/>';
const START_OVER = '<path d="M5 9 L27 8.5 M12 8.5 C 12 4, 20 4, 20 8.5 M8 9 L9.5 27 L22.5 27 L24 9 M13.5 14 L14 22 M18.5 14 L18 22"/>';

/** A hand-drawn icon (paths in a 32x32 box). */
function iconSvg(paths: string, size: number): string {
  return `<svg viewBox="0 0 32 32" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

const PLACES: Array<[WearPlace, string]> = [['face', 'on her face'], ['hat', 'a hat']];

/** What the sheet needs to know to dress her. */
export interface Dressing {
  /** Her head in 3D: its canvas lies behind the drawing. */
  head: { canvas: HTMLCanvasElement; render(blink: number): void };
  worn(): Worn[];
  put(drawing: WearDrawing): void;
  takeOff(id: number): void;
}

const PAPER: Stroke = {
  tool: 'line',
  color: '#3a3a46',
  width: 2.2,
  points: [8, 8, 504, 8, 504, 504, 8, 504, 8, 8],
  seed: 5,
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

export class DrawingSheet {
  private root = el('div', 'qd');
  /** From back to front: paper, her head (when dressing her), the drawing. */
  private stack = el('div', 'qd-stack');
  private paper = el('canvas', 'qd-under');
  /** Her head and what she wears, faded together. */
  private her = el('div', 'qd-under qd-head');
  private wornCanvas = el('canvas', 'qd-under');
  private canvas = el('canvas', 'qd-canvas');
  private ctx = this.canvas.getContext('2d')!;
  /** The drawing alone (so the rubber does not rub out the paper). */
  private layer = document.createElement('canvas');
  private layerCtx = this.layer.getContext('2d')!;
  private nameInput = el('input', 'qd-name');
  private ownInput = el('input', 'qd-own');
  private chips = el('div', 'qd-chips');
  private status = el('div', 'qd-status');
  private turbulence!: SVGElement;

  private wornList = el('div', 'qd-thumbs');
  private readyList = el('div', 'qd-thumbs');
  private scratch = document.createElement('canvas');
  /** Set while drawing something for her to wear. */
  private dressing: Dressing | null = null;
  private place: WearPlace = 'face';
  private placeChosen = false;
  /** How clearly her head shows behind the drawing. */
  private herAlpha = 0.6;
  private blink = -1;
  private nextBlink = 0;

  private strokes: Stroke[] = [];
  private history: Stroke[][] = [];
  private current: Stroke | null = null;
  private pointer = -1;
  private tool: Tool = 'line';
  private color = COLORS[0];
  private width = WIDTHS[0];
  private size = SIZES[1][1];
  private attributes = new Set<string>();
  private frame = 0;
  private raf = 0;
  private seed = 1;
  private dirty = true;
  private still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private refreshers: Array<() => void> = [];

  constructor(
    parent: HTMLElement,
    private onDone: (d: Drawing) => void,
    private onToggle: (open: boolean) => void,
  ) {
    const px = SHEET * Math.min(2, Math.max(1, window.devicePixelRatio));
    for (const c of [this.canvas, this.paper, this.wornCanvas, this.layer, this.scratch]) c.width = c.height = Math.round(px);
    this.root.insertAdjacentHTML(
      'beforeend',
      `<svg class="qd-defs" width="0" height="0" aria-hidden="true"><filter id="qd-boil">
        <feTurbulence type="turbulence" baseFrequency="0.035" numOctaves="2" seed="1" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" xChannelSelector="R" yChannelSelector="G" />
      </filter></svg>`,
    );
    this.turbulence = this.root.querySelector('feTurbulence')!;
    const sheet = el('div', 'qd-sheet');
    this.her.append(this.wornCanvas);
    this.stack.append(this.paper, this.her, this.canvas);
    sheet.append(this.buildTools(), this.stack, this.buildFacts());
    this.root.append(sheet);
    parent.appendChild(this.root);
    this.bindDrawing();
    // nothing typed or pressed in here reaches the world
    this.root.addEventListener('keydown', (e) => this.onKey(e));
    this.root.tabIndex = -1;
  }

  get isOpen(): boolean {
    return this.root.classList.contains('show');
  }

  /** Draw something for the world. */
  open(name = ''): void {
    this.dressing = null;
    this.begin(name);
  }

  /** Draw something for her to wear. */
  openDressing(dressing: Dressing): void {
    this.dressing = dressing;
    this.place = 'face';
    this.placeChosen = false;
    this.blink = -1;
    this.nextBlink = performance.now() + 1500;
    this.begin('');
    this.renderWorn();
  }

  private begin(name: string): void {
    this.root.classList.toggle('dress', !!this.dressing);
    const head = this.dressing?.head.canvas;
    if (head && head.parentElement !== this.her) {
      head.classList.add('qd-under');
      this.her.prepend(head);
    }
    this.her.style.opacity = String(this.herAlpha);
    this.nameInput.placeholder = this.dressing ? 'hat, glasses …' : 'what is it?';
    this.refresh();
    this.strokes = [];
    this.history = [];
    this.current = null;
    this.attributes.clear();
    this.nameInput.value = name;
    this.ownInput.value = '';
    this.status.textContent = '';
    this.renderChips();
    this.root.classList.add('show');
    this.onToggle(true);
    this.root.focus({ preventScroll: true });
    this.dirty = true;
    const tick = (now: number) => {
      this.raf = requestAnimationFrame(tick);
      const f = this.still ? 0 : Math.floor((now / 1000) * BOIL_FPS);
      if (f % BOIL_FRAMES !== this.frame) {
        this.frame = f % BOIL_FRAMES;
        this.turbulence.setAttribute('seed', String(this.frame + 1));
        this.dirty = true;
      }
      if (this.dressing) this.blinkHer(now);
      if (this.dirty) this.paint();
    };
    this.raf = requestAnimationFrame(tick);
  }

  close(): void {
    cancelAnimationFrame(this.raf);
    this.root.classList.remove('show');
    this.onToggle(false);
  }

  // ------------------------------------------------------------ building

  private button(label: string, cls: string, onClick: () => void, isOn?: () => boolean): HTMLButtonElement {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', () => {
      onClick();
      this.refresh();
    });
    if (isOn) {
      const update = () => {
        b.classList.toggle('on', isOn());
        b.setAttribute('aria-pressed', String(isOn()));
      };
      this.refreshers.push(update);
      update();
    }
    return b;
  }

  private refresh(): void {
    for (const r of this.refreshers) r();
  }

  private buildTools(): HTMLElement {
    const box = el('div', 'qd-side qd-tools');
    const tools = el('div', 'qd-row');
    for (const [tool, label, icon] of TOOLS) {
      const b = this.button('', 'qd-btn qd-tool', () => (this.tool = tool), () => this.tool === tool);
      b.innerHTML = iconSvg(icon, 30);
      b.ariaLabel = label;
      b.title = label;
      tools.append(b);
    }
    box.append(tools);
    const colors = el('div', 'qd-colors');
    for (const c of COLORS) {
      const b = this.button('', 'qd-color', () => {
        this.color = c;
        if (this.tool === 'erase') this.tool = 'line';
      }, () => this.color === c);
      b.style.setProperty('--c', c);
      b.ariaLabel = `colour ${c}`;
      colors.append(b);
    }
    const widths = el('div', 'qd-widths');
    for (const w of WIDTHS) {
      const b = this.button('', 'qd-width', () => (this.width = w), () => this.width === w);
      b.style.setProperty('--w', `${Math.max(4, w)}px`);
      b.ariaLabel = `line width ${w}`;
      widths.append(b);
    }
    box.append(colors, widths);
    const undo = this.button('undo', 'qd-btn qd-with-icon', () => this.undo());
    undo.insertAdjacentHTML('afterbegin', iconSvg(UNDO, 22));
    const over = this.button('start over', 'qd-btn qd-with-icon', () => {
      if (this.strokes.length) this.change([]);
    });
    over.insertAdjacentHTML('afterbegin', iconSvg(START_OVER, 22));
    box.append(undo, over);
    return box;
  }

  private buildFacts(): HTMLElement {
    const box = el('div', 'qd-side qd-facts');
    this.nameInput.maxLength = 24;
    this.nameInput.spellcheck = false;
    this.nameInput.autocomplete = 'off';
    this.ownInput.placeholder = '+ something else';
    this.ownInput.maxLength = 18;
    this.ownInput.spellcheck = false;
    this.ownInput.autocomplete = 'off';
    const addOwn = () => {
      const v = this.ownInput.value.trim().toLowerCase();
      this.ownInput.value = '';
      if (!v) return;
      this.attributes.add(v);
      this.renderChips();
    };
    this.ownInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addOwn();
    });
    this.ownInput.addEventListener('blur', addOwn);
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.finish();
    });
    const sizes = el('div', 'qd-row');
    for (const [label, s] of SIZES) sizes.append(this.button(label, 'qd-btn', () => (this.size = s), () => this.size === s));
    const done = el('div', 'qd-row qd-done');
    done.append(
      this.button('done!', 'qd-btn qd-place', () => this.finish()),
      this.button('never mind', 'qd-btn', () => this.close()),
    );
    const thing = el('div', 'qd-facts-in qd-for-thing');
    thing.append(el('div', 'qd-label', 'it is …'), this.chips, this.ownInput, el('div', 'qd-label', 'and'), sizes);
    const wear = el('div', 'qd-facts-in qd-for-wear');
    const places = el('div', 'qd-row');
    for (const [p, label] of PLACES) {
      places.append(this.button(label, 'qd-btn', () => {
        this.place = p;
        this.placeChosen = true;
      }, () => this.place === p));
    }
    const fade = el('input', 'qd-fade');
    fade.type = 'range';
    fade.min = '0';
    fade.max = '100';
    fade.value = String(this.herAlpha * 100);
    fade.ariaLabel = 'how clearly she shows';
    fade.addEventListener('input', () => {
      this.herAlpha = Number(fade.value) / 100;
      this.her.style.opacity = String(this.herAlpha);
      this.dirty = true;
    });
    const fadeRow = el('label', 'qd-fade-row');
    fadeRow.append(el('span', 'qd-label', 'see her'), fade);
    const wardrobe = el('div', 'qd-facts-in qd-for-wear');
    wardrobe.append(el('div', 'qd-label', 'she is wearing'), this.wornList, el('div', 'qd-label', 'put on'), this.readyList, el('div', 'qd-label', '… or draw your own'));
    wear.append(places, fadeRow);
    box.append(wardrobe, this.nameInput, thing, wear, done, this.status);
    return box;
  }

  private renderChips(): void {
    this.chips.replaceChildren();
    for (const a of new Set([...ATTRIBUTES, ...this.attributes])) {
      const b = el('button', 'qd-btn', a);
      b.type = 'button';
      const sync = () => {
        b.classList.toggle('on', this.attributes.has(a));
        b.setAttribute('aria-pressed', String(this.attributes.has(a)));
      };
      b.addEventListener('click', () => {
        if (!this.attributes.delete(a)) this.attributes.add(a);
        sync();
      });
      sync();
      this.chips.append(b);
    }
  }

  /** In the template she only blinks. */
  private blinkHer(now: number): void {
    let lids = 0;
    if (now > this.nextBlink && !this.still) {
      const t = (now - this.nextBlink) / 200;
      if (t < 1) lids = Math.sin(t * Math.PI);
      else this.nextBlink = now + 2000 + Math.random() * 3500;
    }
    if (lids === this.blink) return;
    this.blink = lids;
    this.dressing?.head.render(lids);
  }

  private thumbButton(w: WearDrawing, label: string, onClick: () => void): HTMLButtonElement {
    const b = el('button', 'qd-thumb');
    b.type = 'button';
    b.title = b.ariaLabel = label;
    b.append(thumbnail(w.strokes));
    b.addEventListener('click', () => {
      onClick();
      this.renderWorn();
      this.dirty = true;
    });
    return b;
  }

  /** What she wears (a click takes it off), and what lies ready. */
  private renderWorn(): void {
    const d = this.dressing;
    if (!d) return;
    const worn = d.worn();
    this.wornList.replaceChildren();
    if (!worn.length) this.wornList.append(el('div', 'qd-label', 'nothing yet'));
    for (const w of worn) {
      const b = this.thumbButton(w, `take off the ${w.name}`, () => d.takeOff(w.id));
      b.append(el('span', 'qd-off', '×'));
      this.wornList.append(b);
    }
    if (worn.length > 1) {
      const all = el('button', 'qd-btn', 'take everything off');
      all.type = 'button';
      all.addEventListener('click', () => {
        for (const w of d.worn()) d.takeOff(w.id);
        this.renderWorn();
        this.dirty = true;
      });
      this.wornList.append(all);
    }
    this.readyList.replaceChildren();
    for (const w of READY_MADE) {
      if (worn.some((k) => k.ready === w.ready)) continue;
      this.readyList.append(this.thumbButton(w, w.name, () => d.put(w)));
    }
  }
  /** Until you choose: what sits mostly above her eyes is a hat. */
  private guessPlace(): void {
    if (!this.dressing || this.placeChosen) return;
    const box = boundsOf(this.strokes);
    if (!box) return;
    this.place = box.y + box.h / 2 < SHEET * 0.45 ? 'hat' : 'face';
    this.refresh();
  }

  // ------------------------------------------------------------ drawing

  private bindDrawing(): void {
    const at = (e: PointerEvent): [number, number] => {
      const r = this.canvas.getBoundingClientRect();
      const q = (v: number) => Math.round(Math.min(SHEET, Math.max(0, v)) * 10) / 10;
      return [q(((e.clientX - r.left) / r.width) * SHEET), q(((e.clientY - r.top) / r.height) * SHEET)];
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.current || e.button !== 0) return;
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
      this.root.focus({ preventScroll: true });
      this.status.textContent = '';
      if (this.tool === 'bucket') {
        this.pour(at(e));
        return;
      }
      this.pointer = e.pointerId;
      this.canvas.setPointerCapture(e.pointerId);
      const width = this.tool === 'erase' ? this.width * 2.2 : this.width;
      this.current = { tool: this.tool, color: this.color, width, points: at(e), seed: this.seed++ };
      this.status.textContent = '';
      this.dirty = true;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.current || e.pointerId !== this.pointer) return;
      const pts = this.current.points;
      const events = e.getCoalescedEvents?.() ?? [];
      for (const ev of events.length ? events : [e]) {
        const [x, y] = at(ev);
        if (Math.hypot(x - pts[pts.length - 2], y - pts[pts.length - 1]) > 1.5) pts.push(x, y);
      }
      this.dirty = true;
    });
    const end = (e: PointerEvent) => {
      if (!this.current || e.pointerId !== this.pointer) return;
      this.change([...this.strokes, this.current]);
      this.current = null;
      this.guessPlace();
      this.dirty = true;
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }

  private change(strokes: Stroke[]): void {
    this.history.push(this.strokes);
    this.strokes = strokes;
    this.dirty = true;
  }

  private pour([x, y]: [number, number]): void {
    const result = pour(this.strokes, x, y, this.color, this.seed++);
    if ('problem' in result) this.status.textContent = result.problem;
    else this.change(result.strokes);
    this.guessPlace();
  }

  private undo(): void {
    this.strokes = this.history.pop() ?? this.strokes;
    this.dirty = true;
  }

  private paint(): void {
    this.dirty = false;
    const k = this.canvas.width / SHEET;
    const l = this.layerCtx;
    l.setTransform(1, 0, 0, 1, 0, 0);
    l.clearRect(0, 0, this.layer.width, this.layer.height);
    l.setTransform(k, 0, 0, k, 0, 0);
    drawStrokes(l, this.current ? [...this.strokes, this.current] : this.strokes, this.frame);
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const p = this.paper.getContext('2d')!;
    p.setTransform(1, 0, 0, 1, 0, 0);
    p.clearRect(0, 0, this.paper.width, this.paper.height);
    p.setTransform(k, 0, 0, k, 0, 0);
    drawStrokes(p, [{ ...PAPER, tool: 'fill', color: '#f4efe2' }, PAPER], this.frame);
    if (this.dressing) this.paintWorn(k);
    c.drawImage(this.layer, 0, 0);
  }

  /** What she already wears, on top of her head. */
  private paintWorn(k: number): void {
    const c = this.wornCanvas.getContext('2d')!;
    c.clearRect(0, 0, this.wornCanvas.width, this.wornCanvas.height);
    const s = this.scratch.getContext('2d')!;
    for (const w of this.dressing?.worn() ?? []) {
      s.setTransform(1, 0, 0, 1, 0, 0);
      s.clearRect(0, 0, this.scratch.width, this.scratch.height);
      s.setTransform(k, 0, 0, k, 0, 0);
      drawStrokes(s, w.strokes, this.frame);
      c.drawImage(this.scratch, 0, 0);
    }
  }

  // ------------------------------------------------------------ done

  private onKey(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === 'Escape') this.close();
    const typing = e.target instanceof HTMLInputElement;
    if (!typing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undo();
    }
  }

  private finish(): void {
    const own = this.ownInput.value.trim().toLowerCase();
    if (own) this.attributes.add(own);
    if (this.dressing && !this.strokes.length) {
      this.close(); // only put something on or took it off
      return;
    }
    if (!boundsOf(this.strokes)) {
      this.status.textContent = 'draw something first';
      return;
    }
    const name = this.nameInput.value.trim().toLowerCase();
    if (!name) {
      this.status.textContent = 'give it a name';
      this.nameInput.focus();
      return;
    }
    this.close();
    if (this.dressing) this.dressing.put({ name, strokes: this.strokes, place: this.place });
    else this.onDone({ name, attributes: [...this.attributes], strokes: this.strokes, size: this.size });
  }
}
