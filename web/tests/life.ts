// Headless life: no 3D, only the mind with a simple world of distances.
import { Mind, type Option } from '../src/mind/mind';
import { beliefs, kindLine } from '../src/mind/report';
import { SENSATIONS, BITES, type Thing } from '../src/engine/things';
import type { Activity } from '../src/engine/body';
import { randomFrom } from '../src/ai/nn';

const DAY = 1440;
let nextId = 1;
export function thing(name: string, attributes: string[], seed: number): Thing {
  const r = randomFrom(seed * 7919 + 13);
  const look = Array.from({ length: 8 }, () => r() * 2 - 1);
  return { id: nextId++, kind: name, name, attributes, look, position: { x: 0, y: 0, z: 0 } as never, radius: 0.3, width: 1, height: 1, bites: BITES };
}

export class Life {
  t = 0.42 * DAY;
  log: Array<{ t: number; deed: string; name?: string }> = [];
  spent: Record<string, number> = {};
  regrow = 0;
  rnd: () => number;
  pos = new Map<Thing, number>();
  need = 0; needN = 0;
  constructor(public mind: Mind, public things: Thing[], seed: number) {
    this.rnd = randomFrom(seed);
    for (const t of things) { this.pos.set(t, 3 + this.rnd() * 9); mind.notice(t); }
  }
  get night() { const d = (this.t / DAY) % 1; return d < 0.23 || d > 0.79; }
  pass(sec: number, a: Activity, until?: () => boolean) {
    const dt = 0.1;
    for (let s = 0; s < sec; s += dt) {
      this.mind.update(dt, a, this.night); this.t += dt;
      this.need += this.mind.body.need * dt; this.needN += dt;
      this.regrow += dt;
      if (this.regrow > 45) { this.regrow = 0; for (const t of this.things) t.bites = Math.min(BITES, t.bites + 1); }
      if (until?.()) return;
    }
  }
  live(seconds: number) {
    const end = this.t + seconds;
    while (this.t < end) {
      const t0 = this.t;
      const o: Option[] = (['stand', 'stroll', 'sit', 'sleep', 'hop'] as const).map((deed) => ({ deed, distance: 0 }));
      for (const th of this.things) {
        const distance = this.pos.get(th)!;
        o.push({ deed: 'touch', thing: th, distance }, { deed: 'eat', thing: th, distance });
        if (distance < 2) o.push({ deed: 'backOff', thing: th, distance });
      }
      const tired = this.mind.body.exhausted;
      const c = this.mind.decide(tired ? o.filter((x) => x.deed === 'sleep') : o.filter((x) => x.deed !== 'sleep' || this.mind.body.canSleep), this.night);
      this.log.push({ t: this.t, deed: c.deed, name: c.thing?.name });
      const b = this.mind.body.state;
      switch (c.deed) {
        case 'stand': this.pass(2 + this.rnd() * 3, 'stand'); break;
        case 'stroll': for (const th of this.things) this.pos.set(th, 3 + this.rnd() * 9); this.pass(6, 'walk'); break;
        case 'sit': this.pass(10 + this.rnd() * 12, 'rest'); break;
        case 'hop': this.pass(2, 'stand'); break;
        case 'sleep': this.pass(900, 'sleep', () => this.t - t0 > 10 && b.tired < 0.06); break;
        case 'backOff': this.pass(2, 'walk'); this.pos.set(c.thing!, 3); break;
        default: {
          const th = c.thing!;
          this.pass(c.distance, 'walk');
          for (const x of this.things) this.pos.set(x, x === th ? 0.5 : 3 + this.rnd() * 9);
          this.mind.sense([{ thing: th, distance: 0.5 }]);
          this.pass(1.5, 'stand');
          this.mind.contact(th, c.deed === 'eat' ? 'mouth' : 'touch');
          this.pass(1.5, 'stand');
        }
      }
      this.spent[c.deed] = (this.spent[c.deed] ?? 0) + this.t - t0;
    }
  }
}

const WORLD = () => [
  thing('cactus', ['sharp'], 1), thing('fire', ['hot'], 2), thing('apple', ['edible', 'sweet'], 3),
  thing('lemon', ['edible', 'sour'], 4), thing('pillow', ['soft'], 5), thing('stone', ['cold'], 6), thing('honey', ['edible', 'sweet', 'sticky'], 7),
];

const mode = process.argv[2];
if (mode === 'none') {
} else if (mode === 'pain') {
  for (let seed = 1; seed <= 5; seed++) {
    const m = new Mind(seed * 777);
    const l = new Life(m, WORLD(), seed);
    const [c, , , , p] = l.things;
    const knife = thing('knife', ['sharp'], 40), feather = thing('feather', ['soft'], 41);
    const show = (tag: string) => console.log(tag, 'cactus', f(m, c), 'pillow', f(m, p), 'NEW knife', f(m, knife), 'NEW feather', f(m, feather));
    const f = (mm: Mind, t: Thing) => { const a = mm.appraise(t, false, 'eyes'); return `pain ${a.pain.toFixed(2)} nov ${a.novelty.toFixed(2)} val ${a.value.toFixed(2)} |`; };
    show('newborn'); m.contact(c, 'touch'); l.pass(10, 'stand'); show('1x sharp');
    m.contact(p, 'touch'); m.contact(l.things[5], 'touch'); l.pass(10, 'stand'); show('+soft,cold');
    m.contact(thing('thorn', ['sharp'], 50), 'touch'); l.pass(10, 'stand'); show('2x sharp');
    console.log('   ', beliefs(m).join(' · '));
  }
} else {
  const days = Number(process.argv[3] ?? 3);
  for (const seed of [Number(process.argv[4] ?? 1)]) {
    const m = new Mind(seed * 99991);
    const l = new Life(m, WORLD(), seed);
    for (let d = 0; d < days; d++) {
      l.log = []; l.spent = {}; l.need = l.needN = 0;
      const t0 = performance.now();
      l.live(DAY);
      const contacts: Record<string, number> = {};
      for (const e of l.log) if (e.name) contacts[`${e.deed} ${e.name}`] = (contacts[`${e.deed} ${e.name}`] ?? 0) + 1;
      console.log(`seed ${seed} day ${d + 1} ${JSON.stringify(Object.fromEntries(Object.entries(m.body.state).map(([k, v]) => [k, +v.toFixed(2)])))} need ${(l.need / l.needN).toFixed(2)} (${((performance.now() - t0) / 1000).toFixed(1)}s) time:`, Object.entries(l.spent).map(([k, v]) => `${k} ${Math.round((v / DAY) * 100)}%`).join(' '), '|', Object.entries(contacts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));
    }
    console.log('  beliefs:', beliefs(m).join(' · '));
    console.log('  ', m.kinds.all.map(kindLine).join('\n   '));
  }
}
