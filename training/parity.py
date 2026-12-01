"""Texts and their tokens, to compare the browser's tokenizer with (web/tests/tokenizer.ts)."""
import json
import random
from pathlib import Path

from tokenizer import load

DATA = Path(__file__).parent / 'data'


def main() -> None:
    rnd = random.Random(5)
    tok = load()
    texts = ['', ' ', '  a', 'a\n\nb ', "don't won't I'll we've it's I'M y'all 'tis", 'ä ö ü ß € 漢字 🌸🙂 naïve', '12345 3.14 a1b2', '...!?--- "quoted" (x) [you] <grin>x<end>[her]',
             '\t tab\r\n', 'glimmerberry Plonk vessa quoxle', "''s '' 'tx", 'a' * 60]
    with (DATA / 'voice_train.jsonl').open(encoding='utf8') as f:
        rows = [json.loads(x) for x in f]
    texts += [r['prompt'] + r['reply'] for r in rnd.sample(rows, 1500)]
    with (DATA / 'language.jsonl').open(encoding='utf8') as f:
        for i, line in enumerate(f):
            if i == 1500:
                break
            texts.append('\n'.join(json.loads(line)))
    signs = 'abc XYZ 019 \'".,!?[]<>{}\n\t-_äé🙂'
    texts += [''.join(rnd.choice(signs) for _ in range(rnd.randint(1, 40))) for _ in range(1000)]
    (DATA / 'parity.json').write_text(json.dumps([{'text': t, 'ids': tok.encode(t).ids} for t in texts]), 'utf8')
    print(len(texts), 'texts')


if __name__ == '__main__':
    main()
