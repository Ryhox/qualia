import type { Emotion } from '../character/emotions';
import type { FromWorker, ToWorker } from './voice.worker';

/** How her voice is loading, for the loading screen. */
export type VoiceProgress = Omit<Extract<FromWorker, { type: 'progress' }>, 'type'>;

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
  /** Tokens the model can read at once (known once it is ready). */
  context = 0;
  private ready = false;
  private worker: Worker;
  private next = 1;
  private talk: { id: number; listener: Listener; text: string; emotion: Emotion } | null = null;
  private waiting: { prompt: () => string; listener: Listener } | null = null;
  /** While loading: which voice, how many bytes are there of how many, then waking up. */
  onProgress: ((p: VoiceProgress) => void) | null = null;
  /** Once what was said before is read (after `prepare`). */
  onPrepared: (() => void) | null = null;
  /** Once it can speak, or once it is clear that it cannot. */
  onSettled: ((ready: boolean) => void) | null = null;
  /** A bigger voice took over (it has read nothing yet). */
  onUpgraded: (() => void) | null = null;

  constructor(base: string) {
    this.worker = new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.heard(e.data);
    this.worker.onerror = (e) => {
      this.status = `failed: ${e.message}`;
      this.onSettled?.(false);
    };
    this.send({ type: 'load', base: new URL(base, location.href).href, only: new URLSearchParams(location.search).get('voice') ?? undefined });
  }

  /** The world's own files are in: her download may take the whole line now. */
  go(): void {
    this.send({ type: 'go' });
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

  get isReady(): boolean {
    return this.ready;
  }

  private heard(m: FromWorker): void {
    if (m.type === 'progress') {
      const { type: _, ...p } = m;
      this.onProgress?.(p);
      return;
    }
    if (m.type === 'prepared') {
      this.onPrepared?.();
      return;
    }
    if (m.type === 'ready') {
      this.ready = true;
      this.status = m.what;
      this.context = m.context;
      this.onSettled?.(true);
      if (m.upgraded) this.onUpgraded?.();
      const w = this.waiting;
      this.waiting = null;
      if (w) this.answer(w.prompt, w.listener);
      return;
    }
    if (m.type === 'failed') {
      if (!this.ready) {
        this.status = `none (${m.why})`;
        this.onSettled?.(false);
      }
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
