/**
 * Text to tokens and back: the browser side of training/tokenizer.py (byte-level
 * BPE). Both must do exactly the same; web/tests/tokenizer.ts compares them.
 */
export interface TokenizerData {
  special: string[];
  split: string;
  /** ordered: every token, by id (the special ones too); otherwise the specials come first, then these. */
  vocab: string[];
  ordered?: boolean;
  /** Every digit is a piece of its own, before `split` (SmolLM2). */
  digits?: boolean;
  /** Pairs of token ids, in order of importance. */
  merges: number[];
}

/** The usual trick: every byte gets a printable character. */
function byteCharacters(): string[] {
  const out: string[] = [];
  let extra = 0;
  for (let b = 0; b < 256; b++) {
    const printable = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || (b >= 174 && b <= 255);
    out.push(String.fromCharCode(printable ? b : 256 + extra++));
  }
  return out;
}

const VOCAB_LIMIT = 65536;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class Tokenizer {
  private ids = new Map<string, number>();
  private tokens: string[];
  private specials: Set<string>;
  private cutSpecial: RegExp;
  private cut: RegExp;
  /** Which two tokens become which, and how early. */
  private merges = new Map<number, { rank: number; to: number }>();
  private byteToId: number[];
  private charToByte = new Map<string, number>();
  private cache = new Map<string, number[]>();
  private digits: boolean;

  constructor(data: TokenizerData) {
    this.tokens = data.ordered ? data.vocab : [...data.special, ...data.vocab];
    this.digits = !!data.digits;
    this.tokens.forEach((t, i) => this.ids.set(t, i));
    this.specials = new Set(data.special);
    this.cutSpecial = new RegExp(`(${data.special.map(escape).join('|')})`);
    this.cut = new RegExp(data.split, 'gu');
    for (let i = 0; i < data.merges.length; i += 2) {
      const [a, b] = [data.merges[i], data.merges[i + 1]];
      this.merges.set(a * VOCAB_LIMIT + b, { rank: i / 2, to: this.ids.get(this.tokens[a] + this.tokens[b])! });
    }
    const chars = byteCharacters();
    this.byteToId = chars.map((c) => this.ids.get(c)!);
    chars.forEach((c, b) => this.charToByte.set(c, b));
  }

  /** Special tokens in the text are read as such. */
  encode(text: string): number[] {
    const out: number[] = [];
    for (const part of text.split(this.cutSpecial)) {
      if (!part) continue;
      if (this.specials.has(part)) out.push(this.ids.get(part)!);
      else {
        for (const run of this.digits ? part.split(/(\p{N})/u) : [part]) {
          if (run) for (const piece of run.match(this.cut) ?? []) out.push(...this.piece(piece));
        }
      }
    }
    return out;
  }

  decode(ids: number[]): string {
    let out = '';
    let bytes: number[] = [];
    const flush = () => {
      if (bytes.length) out += new TextDecoder().decode(new Uint8Array(bytes));
      bytes = [];
    };
    for (const id of ids) {
      const t = this.tokens[id];
      if (this.specials.has(t)) {
        flush();
        out += t;
      } else for (const c of t) bytes.push(this.charToByte.get(c)!);
    }
    flush();
    return out;
  }

  /** The id of a token, or undefined. */
  find(token: string): number | undefined {
    return this.ids.get(token);
  }

  id(token: string): number {
    const id = this.ids.get(token);
    if (id === undefined) throw new Error(`no token ${token}`);
    return id;
  }

  private piece(piece: string): number[] {
    const known = this.cache.get(piece);
    if (known) return known;
    const ids = [...new TextEncoder().encode(piece)].map((b) => this.byteToId[b]);
    for (;;) {
      let best = Infinity;
      let to = 0;
      let at = -1;
      for (let i = 0; i + 1 < ids.length; i++) {
        const m = this.merges.get(ids[i] * VOCAB_LIMIT + ids[i + 1]);
        if (m && m.rank < best) [best, to, at] = [m.rank, m.to, i];
      }
      if (at < 0) break;
      ids.splice(at, 2, to);
    }
    if (this.cache.size < 20000) this.cache.set(piece, ids);
    return ids;
  }
}
