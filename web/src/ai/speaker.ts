import { EMOTIONS, type Emotion } from '../character/emotions';
import type { GptConfig, GptEngine } from './gpt';
import { sample } from './sampler';
import type { Tokenizer } from './tokenizer';

/**
 * Turns a prompt into a reply, token by token. The engine remembers what it has
 * read, so only what changed since the last prompt has to be read again.
 */
const LONGEST = 60;

export interface Reply {
  emotion(e: Emotion): void;
  /** All of the text so far. */
  text(t: string): void;
  /** Stop here? */
  stopped(): boolean;
}

export class Speaker {
  /** The tokens the engine has in its cache. */
  private cached: number[] = [];
  private emotions: Map<number, Emotion>;
  private end: number;
  /** Tokens that never appear in what she says. */
  private silent: Set<number>;

  constructor(private engine: GptEngine, private config: GptConfig, private tokenizer: Tokenizer, specials: string[]) {
    this.emotions = new Map(EMOTIONS.map((e) => [tokenizer.id(`<${e}>`), e]));
    this.end = tokenizer.id('<end>');
    this.silent = new Set(specials.map((s) => tokenizer.id(s)).filter((id) => id !== this.end));
  }

  /** Reads ahead, while you are still typing. */
  async prepare(prompt: string): Promise<void> {
    await this.feed(this.tokens(prompt));
  }

  async say(prompt: string, reply: Reply): Promise<void> {
    let scores = await this.feed(this.tokens(prompt));
    if (reply.stopped()) return;
    const mood = sample(scores, (id) => this.emotions.has(id), []);
    reply.emotion(this.emotions.get(mood)!);
    const said: number[] = [];
    let token = mood;
    while (said.length < LONGEST && this.cached.length < this.config.context) {
      scores = await this.feed([...this.cached, token]);
      if (reply.stopped()) return;
      token = sample(scores, (id) => !this.silent.has(id), said);
      if (token === this.end) break;
      said.push(token);
      const text = this.tokenizer.decode(said);
      if (text.includes('\n')) break;
      reply.text(text.trim());
    }
  }

  /** Whatever the engine has read already is not read again. */
  private async feed(tokens: number[]): Promise<Float32Array> {
    let same = 0;
    // the last token is always read: its scores are what is asked for
    while (same < tokens.length - 1 && tokens[same] === this.cached[same]) same++;
    this.cached = this.cached.slice(0, same);
    const scores = await this.engine.read(tokens.slice(same), same);
    this.cached = tokens;
    return scores;
  }

  private tokens(prompt: string): number[] {
    return this.tokenizer.encode(prompt).slice(-(this.config.context - LONGEST - 2));
  }
}
