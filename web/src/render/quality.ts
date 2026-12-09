import type { DirectionalLight, WebGLRenderer } from 'three';

/** The sharpest the island is drawn: the screen's own pixels, but not more than this. */
const MOST = 1.75;
/** Never blurrier than this many pixels per screen point. */
const LEAST = 0.4;
/** Slower than this (seconds a frame, on average) and the island is drawn with less work. */
const SLOW = 1 / 40;
/** Faster than this for a while, and pixels come back (above any screen's own rate, 60 Hz included). */
const FAST = 1 / 45;
/** Seconds of frames looked at before changing anything (and at least this many frames). */
const LOOK = 2;
const FRAMES = 3;
const SETTLE = 6;
/** The smallest shadow map on a slow computer. */
const SMALL_SHADOW = 2048;

/**
 * Keeps the island smooth on weak computers. When frames get slow, first the
 * shadows are drawn every second frame and on a smaller map (this helps both a
 * slow processor and slow graphics), then the island is drawn with fewer
 * pixels (the look stays the same, only softer). A pixel step that does not
 * help is taken back: then the processor is the limit, not the drawing. Fast
 * computers never notice anything.
 */
export class Quality {
  private scale = 1;
  /** 0: everything; 1: shadows every second frame; 2: and a smaller shadow map. */
  private light = 0;
  private since = performance.now();
  private last = performance.now();
  private frames = 0;
  private fastFor = 0;
  private slowBefore = false;
  private frameNo = 0;
  /** After a pixel step down: the frame time before it, to see whether fewer pixels helped at all. */
  private tried: { average: number; scale: number } | null = null;
  /** Until then no pixel step down: fewer pixels did not help. */
  private restUntil = 0;
  /** Off until the island is shown: loading has slow frames of its own. */
  on = false;

  constructor(
    private renderer: WebGLRenderer,
    private sun: DirectionalLight,
    private changed: () => void,
  ) {
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
  }

  /** Pixels per screen point now. */
  get ratio(): number {
    return Math.max(LEAST, Math.min(window.devicePixelRatio, MOST) * this.scale);
  }

  /** What is turned down now, for the debug console. */
  get state(): string {
    return `pixels ${this.ratio.toFixed(2)}, shadows ${this.light === 0 ? 'every frame' : 'every second frame'}, shadow map ${this.sun.shadow.mapSize.x}`;
  }

  /** Once a frame, before drawing. Measures real time, so very slow frames count fully. */
  update(): void {
    this.frameNo++;
    if (this.light === 0 || this.frameNo % 2 === 0) this.renderer.shadowMap.needsUpdate = true;
    const now = performance.now();
    if (!this.on || document.hidden || now - this.last > 5000) {
      // a hidden tab says nothing about the computer: start counting again
      this.since = now;
      this.last = now;
      this.frames = 0;
      return;
    }
    this.last = now;
    this.frames++;
    const seconds = (now - this.since) / 1000;
    if (seconds < LOOK || this.frames < FRAMES) return;
    const average = seconds / this.frames;
    this.since = now;
    this.frames = 0;
    if (this.tried) {
      const tried = this.tried;
      this.tried = null;
      if (average > tried.average * 0.9) {
        // no real gain: the pixels were not what took the time, so keep it sharp
        this.scale = tried.scale;
        this.restUntil = now + 60_000;
        this.slowBefore = false;
        this.applyPixels();
        return;
      }
    }
    const slow = average > SLOW;
    // one slow stretch can be a passing thing; twice in a row (or far too slow) is the computer
    const act = slow && (this.slowBefore || average > 2 * SLOW);
    this.slowBefore = slow;
    if (act && this.light < 2) {
      this.light++;
      if (this.light === 2) this.smallerShadows();
      this.fastFor = 0;
    } else if (act && this.ratio > LEAST && now > this.restUntil) {
      this.tried = { average, scale: this.scale };
      // a bigger step when far too slow (pixels cost with the square of the ratio)
      this.scale *= Math.max(0.5, Math.min(0.85, Math.sqrt(SLOW / average)));
      this.fastFor = 0;
      this.applyPixels();
    } else if (average < FAST && this.scale < 1) {
      this.fastFor += seconds;
      if (this.fastFor >= SETTLE) {
        this.scale = Math.min(1, this.scale * 1.12);
        this.fastFor = 0;
        this.applyPixels();
      }
    } else this.fastFor = 0;
  }

  private smallerShadows(): void {
    const shadow = this.sun.shadow;
    if (shadow.mapSize.x <= SMALL_SHADOW) return;
    shadow.mapSize.set(SMALL_SHADOW, SMALL_SHADOW);
    // made again at the new size on the next shadow pass
    shadow.map?.dispose();
    shadow.map = null;
    this.renderer.shadowMap.needsUpdate = true;
  }

  private applyPixels(): void {
    this.renderer.setPixelRatio(this.ratio);
    this.changed();
  }
}
