import type { VoiceProgress } from '../ai/voice';

/**
 * The screen before the island: only the sky and a progress line (its look is
 * in index.html and loading.css). This only writes the words and moves the line; all the motion
 * there is done by the browser's compositor, so it never stutters while the
 * world and her voice load behind it.
 *
 * It says what is loading: the parts of the world, then her voice with its
 * megabytes, speed and time left. It goes only once she can answer at once:
 * her voice is awake and has read what was said before.
 */
const WORLD_SHARE = 0.2;
const WAKE_SHARE = 0.1;
/** Seconds of download the speed is measured over. */
const WINDOW = 3;

const mb = (bytes: number) => (bytes / 1e6).toFixed(bytes < 1e8 ? 1 : 0);

function left(seconds: number): string {
  if (seconds < 1.5) return 'almost there';
  if (seconds < 60) return `about ${Math.ceil(seconds / 5) * 5} s left`;
  return `about ${Math.round(seconds / 60)} min left`;
}

export class Loading {
  private el = document.getElementById('qi-loading');
  private text = this.el?.querySelector<HTMLElement>('.ql-text') ?? null;
  private fill = this.el?.querySelector<SVGElement>('.ql-fill') ?? null;
  private note = this.el?.querySelector<HTMLElement>('.ql-note') ?? null;
  private world = 0;
  private worldWhat = 'the sky';
  private voice: VoiceProgress | null = null;
  /** After the download: waking up, then reading what was said, then ready (or there is no voice). */
  private stage: 'loading' | 'reading' | 'done' = 'loading';
  private samples: Array<{ t: number; bytes: number }> = [];
  private shown = -1;

  /** The world: 0–1, and what it is busy with. */
  setWorld(done: number, what?: string): void {
    performance.mark(`world ${done.toFixed(2)}`);
    this.world = Math.max(this.world, done);
    if (what) this.worldWhat = what;
    this.draw();
  }

  /** Her voice: bytes of which voice, then waking up. */
  setVoice(p: VoiceProgress): void {
    if (p.stage === 'download' && !p.cached) {
      const now = performance.now() / 1000;
      if (this.voice?.size !== p.size) this.samples = [];
      this.samples.push({ t: now, bytes: p.done });
      while (this.samples.length > 2 && now - this.samples[0].t > WINDOW) this.samples.shift();
    }
    this.voice = p;
    this.draw();
  }

  /** She is awake and reads what was said before. */
  reading(): void {
    this.stage = 'reading';
    this.draw();
  }

  /** Fades away, then is gone for good. */
  finish(): Promise<void> {
    const el = this.el;
    this.stage = 'done';
    if (!el) return Promise.resolve();
    this.setWorld(1);
    if (this.fill) this.fill.style.transform = 'scaleX(1)';
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        el.classList.add('gone');
        window.setTimeout(() => {
          el.remove();
          resolve();
        }, 1700);
      });
    });
  }

  /** Something went wrong before the island could be shown. */
  fail(why: string): void {
    if (this.text) this.text.textContent = 'the island could not wake up';
    if (this.note) this.note.textContent = this.text ? why : `the island could not wake up\n${why}`;
  }

  /** Bytes a second over the last few seconds (0 until there is enough to say). */
  private speed(): number {
    const s = this.samples;
    if (s.length < 2) return 0;
    const span = s[s.length - 1].t - s[0].t;
    return span > 0.8 ? (s[s.length - 1].bytes - s[0].bytes) / span : 0;
  }

  /** "her voice (360M) · 142 / 365 MB · 6.2 MB/s · about 40 s left" */
  private voiceLine(): string {
    const v = this.voice;
    if (!v) return 'her voice · waiting to start';
    const name = `her voice (${v.size})`;
    if (v.stage === 'waking') return `${name} · ${mb(v.total)} MB · trying it on your ${v.on === 'processor' ? 'processor' : 'graphics card'}`;
    if (v.cached) return `${name} · ${mb(v.total)} MB · already on this device, unpacking ${Math.round((v.done / v.total) * 100)} %`;
    if (v.done === 0) return `${name} · 0 / ${mb(v.total)} MB · waits for the island first`;
    const speed = this.speed();
    const parts = [`${name}`, `${mb(v.done)} / ${mb(v.total)} MB`];
    if (speed > 0) parts.push(`${(speed / 1e6).toFixed(1)} MB/s`, left((v.total - v.done) / speed));
    return parts.join(' · ');
  }

  private draw(): void {
    const v = this.voice;
    const bytes = v ? (v.stage === 'waking' ? 1 : v.done / Math.max(1, v.total)) : 0;
    const woke = this.stage !== 'loading' ? 1 : v?.stage === 'waking' ? 0.4 : 0;
    const done = WORLD_SHARE * this.world + (1 - WORLD_SHARE - WAKE_SHARE) * bytes + WAKE_SHARE * woke;
    if (this.fill && Math.abs(done - this.shown) > 0.004) {
      this.shown = done;
      this.fill.style.transform = `scaleX(${Math.max(0.02, Math.min(1, done)).toFixed(3)})`;
    }
    let line: string;
    let note: string;
    if (this.stage === 'reading') {
      line = 'she remembers what was said';
      note = `${v ? `her voice (${v.size}) is awake\n` : ''}reading your last talk, so she can answer at once`;
    } else if (this.world < 1) {
      line = 'the island is waking up';
      note = `the island: ${this.worldWhat}\n${this.voiceLine()}`;
    } else if (v?.stage === 'waking') {
      line = 'she is waking up';
      note = `the island is ready\n${this.voiceLine()}`;
    } else {
      line = 'her voice is finding its way';
      note = `the island is ready\n${this.voiceLine()}`;
    }
    if (this.text && this.text.textContent !== line) this.text.textContent = line;
    if (this.note && this.note.textContent !== note) this.note.textContent = note;
  }
}
