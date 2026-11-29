import { Color, Vector3, Vector4 } from 'three';
import { G } from '../render/globals';
import { worldState } from '../engine/worldState';

/**
 * Day / night: drives the sky blend, sun & moon direction, light and shadow
 * tints, ink colour and the haze below the island. Reports the time of day to
 * the world engine (she gets tired at night later).
 * t: 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset.
 */
interface Key {
  t: number;
  sky: [number, number, number, number]; // morning, day, evening, night
  lit: string;
  shade: string;
  ink: string;
  haze: string;
}

const KEYS: Key[] = [
  { t: 0.0, sky: [0, 0, 0, 1], lit: '#6f7aa8', shade: '#4a5384', ink: '#1c2036', haze: '#2a3258' },
  { t: 0.2, sky: [0, 0, 0, 1], lit: '#6f7aa8', shade: '#4a5384', ink: '#1c2036', haze: '#2a3258' },
  { t: 0.27, sky: [1, 0, 0, 0], lit: '#fff0e6', shade: '#d8cadb', ink: '#3e3848', haze: '#efd8d6' },
  { t: 0.36, sky: [0, 1, 0, 0], lit: '#ffffff', shade: '#ffffff', ink: '#3a3a46', haze: '#e3e8f1' },
  { t: 0.64, sky: [0, 1, 0, 0], lit: '#ffffff', shade: '#ffffff', ink: '#3a3a46', haze: '#e3e8f1' },
  { t: 0.73, sky: [0, 0, 1, 0], lit: '#ffe6d4', shade: '#cdbbd6', ink: '#3c3448', haze: '#e1bcc2' },
  { t: 0.8, sky: [0, 0, 0, 1], lit: '#6f7aa8', shade: '#4a5384', ink: '#1c2036', haze: '#2a3258' },
  { t: 1.0, sky: [0, 0, 0, 1], lit: '#6f7aa8', shade: '#4a5384', ink: '#1c2036', haze: '#2a3258' },
];

const tmpA = new Color();
const tmpB = new Color();

export class DayCycle {
  /** Seconds for a whole day. */
  dayLength = 24 * 60;
  paused = false;
  time = 0.42;

  constructor(private skyWeights: Vector4) {
    this.apply();
  }

  update(dt: number): void {
    if (!this.paused) this.time = (this.time + dt / this.dayLength) % 1;
    this.apply();
  }

  set(t: number): void {
    this.time = ((t % 1) + 1) % 1;
    this.apply();
  }

  private apply(): void {
    const t = this.time;
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].t <= t) i++;
    const a = KEYS[i];
    const b = KEYS[i + 1];
    const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    const e = f * f * (3 - 2 * f);
    this.skyWeights.set(
      a.sky[0] + (b.sky[0] - a.sky[0]) * e,
      a.sky[1] + (b.sky[1] - a.sky[1]) * e,
      a.sky[2] + (b.sky[2] - a.sky[2]) * e,
      a.sky[3] + (b.sky[3] - a.sky[3]) * e,
    );
    const mix = (x: string, y: string, out: Color) => out.copy(tmpA.set(x)).lerp(tmpB.set(y), e);
    mix(a.lit, b.lit, G.uLitTint.value);
    mix(a.shade, b.shade, G.uShadeTint.value);
    mix(a.ink, b.ink, G.uInk.value);
    mix(a.haze, b.haze, G.uHorizon.value);

    // sun path: rises in the east (+x), high in the south-ish (+z, behind the default view), sets west (-x)
    const phi = (t - 0.25) * Math.PI * 2;
    const sunUp = Math.sin(phi);
    const sun = new Vector3(Math.cos(phi), Math.max(sunUp, 0.0) * 1.05 + 0.12, 0.55).normalize();
    // the moon takes over at night, from the opposite side
    const moon = new Vector3(-Math.cos(phi) * 0.6, Math.max(-sunUp, 0.0) + 0.35, -0.4).normalize();
    const k = Math.min(1, Math.max(0, (sunUp + 0.08) / 0.16));
    G.uLightDir.value.copy(moon).lerp(sun, k).normalize();
    worldState.setTime(t);
  }

  get label(): string {
    const h = Math.floor(this.time * 24);
    const m = Math.floor((this.time * 24 - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}
