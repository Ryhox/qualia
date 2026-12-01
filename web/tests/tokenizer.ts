// Does the browser cut text into the same tokens as training/tokenizer.py?
// First: training/.venv/Scripts/python training/parity.py
import { readFileSync } from 'node:fs';
import { Tokenizer } from '../src/ai/tokenizer';

const root = process.argv[2] ?? '..';
const tok = new Tokenizer(JSON.parse(readFileSync(`${root}/web/public/models/tokenizer.json`, 'utf8')));
const cases = JSON.parse(readFileSync(`${root}/training/data/parity.json`, 'utf8')) as Array<{ text: string; ids: number[] }>;
let bad = 0;
for (const c of cases) {
  const ids = tok.encode(c.text);
  if (ids.join() !== c.ids.join() || tok.decode(c.ids) !== c.text) {
    if (bad++ < 5) console.log('differs:', JSON.stringify(c.text), '\n ', ids.join(' '), '\n ', c.ids.join(' '));
  }
}
console.log(`${cases.length - bad}/${cases.length} texts are the same`);
process.exit(bad ? 1 : 0);
