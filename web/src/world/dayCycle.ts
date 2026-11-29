import { Color, Vector3, Vector4 } from 'three';
import { G } from '../render/globals';
import { belowColor } from '../render/skyColors';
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
}

const KEYS: Key[] = [
  { t: 0.0, sky: [0, 0, 0, 1], lit: '#6f7aa8', shade: '#4a5384', ink: '#1c2036' },
  { t: 0.2, sky: [0, 0, 0, 1], lit: '#6f7aa8', shade: '#4a5384', ink: '#1c2036' },
  // sunrise: the sun on the horizon, everything washed in warm orange, lavender shadows
  { t: 0.255, sky: [1, 0, 0, 0], lit: '#ffcf9e', shade: '#c4b0d6', ink: '#3e3848' },
  // golden morning
  { t: 0.31, sky: [0.45, 0.55, 0, 0], lit: '#ffe4bb', shade: '#e2d8ec', ink: '#3c3a48' },
  // the day: golden light, soft lilac shadows
  { t: 0.37, sky: [0, 1, 0, 0], lit: '#fff0d2', shade: '#f0eaf6', ink: '#3a3a46' },
  { t: 0.63, sky: [0, 1, 0, 0], lit: '#fff0d2', shade: '#f0eaf6', ink: '#3a3a46' },
  // golden afternoon
  { t: 0.69, sky: [0, 0.55, 0.45, 0], lit: '#ffdfb2', shade: '#e0d4ea', ink: '#3c3848' },
  // sunset: deep orange light, the sky glows along the horizon
  { t: 0.745, sky: [0, 0, 1, 0], lit: '#ffbf8e', shade: '#bea6d0', ink: '#3c3448' },
  { t: 0.8, sky: [0, 0, 0, 1], lit: '#6f7aa8', shade: '#4a5384', ink: '#1c2036' },
  { t: 1.0, sky: [0, 0, 0, 1], lit: '#6f7aa8', shade: '#4a5384', ink: '#1c2036' },
];

const D2R = Math.PI / 180;
/** Where a rising sun/moon comes out of the clouds, and its highest point (just inside the camera's view). */
const RISE = -27 * D2R;
const PEAK = -12 * D2R;

/** Elevation in the sky for a body whose height in its arc is `up` (-1..1). */
function skyElevation(up: number): number {
  return up >= 0 ? RISE + (PEAK - RISE) * Math.sqrt(up) : RISE + up * 0.6;
}

/** Unit direction for a compass direction (x, z) at elevation el. */
function placeInSky(out: Vector3, x: number, z: number, el: number): void {
  const l = Math.hypot(x, z);
  out.set((x / l) * Math.cos(el), Math.sin(el), (z / l) * Math.cos(el));
}

const tmpA = new Color();
const tmpB = new Color();

export class DayCycle {
  /** Seconds for a whole day. */
  dayLength = 24 * 60;
  paused = false;
  time = 0.42;
  /** Whole days that have passed (time can be dragged across midnight either way). */
  private days = 0;

  constructor(private skyWeights: Vector4) {
    this.apply();
  }

  update(dt: number): void {
    if (!this.paused) this.advanceTo(this.time + dt / this.dayLength);
    this.apply();
  }

  set(t: number): void {
    // take the short way round, so dragging across midnight keeps the clock running smoothly
    let delta = (((t - this.time) % 1) + 1) % 1;
    if (delta > 0.5) delta -= 1;
    this.advanceTo(this.time + delta);
    this.apply();
  }

  private advanceTo(t: number): void {
    this.days += Math.floor(t);
    this.time = t - Math.floor(t);
  }

  /** Game time in seconds, running on through skips (drives the clouds). */
  get clock(): number {
    return (this.days + this.time) * this.dayLength;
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
    // the haze below the island is the colour of the cloud sea in the sky
    belowColor(this.skyWeights, G.uHorizon.value);

    // sun path: rises in the east (+x), high in the south-ish (+z, behind the default view), sets west (-x)
    const phi = (t - 0.25) * Math.PI * 2;
    const sunUp = Math.sin(phi);
    const sun = new Vector3(Math.cos(phi), Math.max(sunUp, 0.0) * 1.05 + 0.12, 0.55).normalize();
    // the moon takes over at night, from the opposite side
    const moon = new Vector3(-Math.cos(phi) * 0.6, Math.max(-sunUp, 0.0) + 0.35, -0.4).normalize();
    const k = Math.min(1, Math.max(0, (sunUp + 0.08) / 0.16));
    G.uLightDir.value.copy(moon).lerp(sun, k).normalize();
    // The visible sun and moon rise out of the sea of clouds below the island and
    // climb only as high as the camera can see (it looks down ~30°), so they
    // always pass through the band of sky behind the island's edge.
    placeInSky(G.uSunDir.value, Math.cos(phi), 0.55, skyElevation(sunUp));
    placeInSky(G.uMoonDir.value, -Math.cos(phi), -0.5, skyElevation(-sunUp));
    G.uSunUp.value = sunUp;
    G.uSunVis.value = Math.min(1, Math.max(0, (sunUp + 0.12) / 0.12));
    G.uMoonVis.value = Math.min(1, Math.max(0, (-sunUp + 0.08) / 0.12));
    G.uCloudShadow.value = 0.55 * k;
    // the clouds run on game time: skipping time makes them race along
    const clock = this.clock;
    G.uCloudDrift.value = (clock * 0.004) % (Math.PI * 2);
    G.uCloudMorph.value = (clock * 0.01) % 1000;
    worldState.setTime(t);
  }


}
