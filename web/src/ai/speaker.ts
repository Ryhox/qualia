import { EMOTIONS, type Emotion } from '../character/emotions';
import type { GptConfig, GptEngine } from './gpt';
import { CHOICE, sample, type Choice } from './sampler';
import type { Tokenizer } from './tokenizer';

/**
 * Turns a prompt into a reply, token by token. The engine remembers what it has
 * read, so only what changed since the last prompt has to be read again.
 * The first token is her emotion (never shown as text), then come her words.
 */
const LONGEST = 60;
/** A prompt is read this many tokens at a time; in between, the page may draw and newer wishes come first. */
const CHUNK = 48;
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/** Her last this many lines may not be copied: no run of RUN tokens of them comes again. */
const RECENT = 6;
const RUN = 4;

export interface Reply {
  emotion(e: Emotion): void;
  /** All of the text so far. */
  text(t: string): void;
  /** Stop here? */
  stopped(): boolean;
}

export interface Format {
  /** The token that ends her line. */
  end: string;
  /** Put in front of every prompt (the system lines of the chat format). */
  prefix: string;
  choice?: Choice;
}

export class Speaker {
  /** The tokens the engine has in its cache. */
  private cached: number[] = [];
  private emotions: Map<number, Emotion>;
  private end: number;
  /** Tokens that never appear in what she says: the special ones, and *stars* (no actions in her words). */
  private silent: Set<number>;
  private prefix: number[];
  private choice: Choice;

  constructor(private engine: GptEngine, private config: GptConfig, private tokenizer: Tokenizer, specials: string[], format: Format = { end: '<end>', prefix: '' }) {
    this.emotions = new Map(EMOTIONS.map((e) => [tokenizer.id(`<${e}>`), e]));
    this.end = tokenizer.id(format.end);
    this.silent = new Set(specials.map((s) => tokenizer.id(s)).filter((id) => id !== this.end));
    // an emotion is only ever her first token, never inside her words
    for (const id of this.emotions.keys()) this.silent.add(id);
    for (let id = 0; id < config.vocab; id++) {
      const piece = tokenizer.decode([id]);
      if (piece.includes('*')) this.silent.add(id);
    }
    this.prefix = tokenizer.encode(format.prefix);
    this.choice = format.choice ?? CHOICE;
  }

  /** Reads ahead, while you are still typing. */
  async prepare(prompt: string, stopped: () => boolean = () => false): Promise<void> {
    await this.feed(this.tokens(prompt), stopped);
  }

  async say(prompt: string, reply: Reply): Promise<void> {
    let scores = await this.feed(this.tokens(prompt), reply.stopped);
    if (!scores || reply.stopped()) return;
    const mood = sample(scores, (id) => this.emotions.has(id), [], this.choice);
    reply.emotion(this.emotions.get(mood)!);
    const said: number[] = [];
    const worn = this.worn(prompt);
    let token = mood;
    let text = '';
    let ended = false;
    while (said.length < LONGEST && this.cached.length < this.config.context) {
      scores = await this.feed([...this.cached, token]);
      if (!scores || reply.stopped()) return;
      const used = said.length >= RUN - 1 ? worn.get(said.slice(1 - RUN).join(',')) : undefined;
      token = sample(scores, (id) => !this.silent.has(id) && !used?.has(id), said, this.choice);
      if (token === this.end) {
        ended = true;
        break;
      }
      said.push(token);
      const next = this.tokenizer.decode(said);
      if (next.includes('\n')) {
        ended = true;
        break;
      }
      text = next;
      reply.text(text.trim());
    }
    // cut off by length: end with the last whole sentence, if there is one
    if (!ended) {
      const whole = text.match(/^[\s\S]*[.!?](?=\s|$)/);
      if (whole) reply.text(whole[0].trim());
    }
  }

  /**
   * What she said in her last lines (the assistant blocks of the prompt): for every
   * run of RUN - 1 tokens, the tokens that followed it. A small model likes to copy
   * itself from one line to the next; this keeps every line her own.
   *
   * Only where a new word starts: a ban in the middle of a word would bend it (a
   * new name is several tokens, "gloopnut" came out as "gloopamp"). Nor at the start
   * of a name from her memory: names are meant to be said again, exactly.
   */
  private worn(prompt: string): Map<string, Set<number>> {
    const lines = [...prompt.matchAll(/<\|im_start\|>assistant\n(?:<[a-z]+>)?([^<]*)<\|im_end\|>/g)].slice(-RECENT);
    const memory = prompt.match(/<\|im_start\|>memory\n([^<]*)<\|im_end\|>/)?.[1] ?? '';
    const names = new Set<number>();
    // things ("glimmerberry: sweet.") and people ("your name is emanuel.", "you call me mo.")
    for (const [, a, b] of memory.matchAll(/(?:^|\. )([a-z][a-z' -]*?)(?: \([a-z ,]+\))?:|(?:name is|call me) ([a-z][a-z'-]*)/g)) {
      const name = a ?? b;
      const big = name[0].toUpperCase() + name.slice(1);
      for (const form of [` ${name}`, ` ${big}`, name, big]) {
        const first = this.tokenizer.encode(form)[0];
        if (first !== undefined) names.add(first);
      }
    }
    const out = new Map<string, Set<number>>();
    for (const [, text] of lines) {
      const ids = this.tokenizer.encode(text);
      for (let i = RUN - 1; i < ids.length; i++) {
        if (!this.startsWord(ids[i]) || names.has(ids[i])) continue;
        const key = ids.slice(i - RUN + 1, i).join(',');
        if (!out.has(key)) out.set(key, new Set());
        out.get(key)!.add(ids[i]);
      }
    }
    return out;
  }

  private starts = new Map<number, boolean>();

  /** Does this token begin a new word (a space or a mark first)? */
  private startsWord(id: number): boolean {
    let known = this.starts.get(id);
    if (known === undefined) {
      known = /^[^a-zA-Z0-9']/.test(this.tokenizer.decode([id]));
      this.starts.set(id, known);
    }
    return known;
  }

  /** Whatever the engine has read already is not read again. */
  private async feed(tokens: number[], stopped: () => boolean = () => false): Promise<Float32Array | null> {
    let same = 0;
    // the last token is always read: its scores are what is asked for
    while (same < tokens.length - 1 && tokens[same] === this.cached[same]) same++;
    this.cached = this.cached.slice(0, same);
    let scores: Float32Array | null = null;
    for (let at = same; at < tokens.length; at += CHUNK) {
      const end = Math.min(at + CHUNK, tokens.length);
      scores = await this.engine.read(tokens.slice(at, end), at);
      this.cached = tokens.slice(0, end);
      if (end < tokens.length) {
        await pause();
        // what is read so far stays read: the next wish goes on from there
        if (stopped()) return null;
      }
    }
    return scores;
  }

  /** The prefix, and as much of the prompt as fits (its oldest part goes first). */
  private tokens(prompt: string): number[] {
    const room = this.config.context - LONGEST - 2 - this.prefix.length;
    return [...this.prefix, ...this.tokenizer.encode(prompt).slice(-room)];
  }
}
