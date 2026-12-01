import type { Emotion } from '../character/emotions';
import type { FromWorker, ToWorker } from './voice.worker';

export interface Listener {
  emotion(e: Emotion): void;
  /** All of the text so far. */
  text(t: string): void;
  /** It is over; `text` is everything she said (maybe nothing). */
  done(text: string, emotion: Emotion): void;
}

/** Her voice: the language model in its worker. What you say before it is loaded is answered once it is. */
export class Voice {
  /** "6M, graphics, 120 tokens/s", or why there is none. */
  status = 'loading';
  private ready = false;
  private worker: Worker;
  private next = 1;
  private talk: { id: number; listener: Listener; text: string; emotion: Emotion } | null = null;
  private waiting: { prompt: () => string; listener: Listener } | null = null;

  constructor(base: string) {
    this.worker = new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.heard(e.data);
    this.worker.onerror = (e) => (this.status = `failed: ${e.message}`);
    this.send({ type: 'load', base: new URL(base, location.href).href });
  }

  get speaking(): boolean {
    return this.talk !== null;
  }

  /** Is there a voice, or will there be one? */
  get available(): boolean {
    return this.ready || this.status === 'loading';
  }

  /** Reads ahead while you type. */
  prepare(prompt: () => string): void {
    if (this.ready && !this.talk) this.send({ type: 'prepare', prompt: prompt() });
  }

  /** Answers; whatever she was still saying is cut off. */
  answer(prompt: () => string, listener: Listener): void {
    this.interrupt();
    if (!this.ready) {
      this.waiting = { prompt, listener };
      return;
    }
    const id = this.next++;
    this.talk = { id, listener, text: '', emotion: 'none' };
    this.send({ type: 'say', id, prompt: prompt() });
  }

  interrupt(): void {
    if (!this.talk) return;
    const { listener, text, emotion } = this.talk;
    this.talk = null;
    this.send({ type: 'stop' });
    listener.done(text, emotion);
  }

  private heard(m: FromWorker): void {
    if (m.type === 'ready') {
      this.ready = true;
      this.status = m.what;
      const w = this.waiting;
      this.waiting = null;
      if (w) this.answer(w.prompt, w.listener);
      return;
    }
    if (m.type === 'failed') {
      if (!this.ready) this.status = `none (${m.why})`;
      console.warn('her voice:', m.why);
      return;
    }
    const t = this.talk;
    if (!t || t.id !== m.id) return;
    if (m.type === 'emotion') {
      t.emotion = m.emotion;
      t.listener.emotion(m.emotion);
    } else if (m.type === 'text') {
      t.text = m.text;
      t.listener.text(m.text);
    } else {
      this.talk = null;
      t.listener.done(t.text, t.emotion);
    }
  }

  private send(m: ToWorker): void {
    this.worker.postMessage(m);
  }
}
