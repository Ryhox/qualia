"""Her tokenizer: a byte-level BPE with 8192 tokens, trained on our own data.

    python tokenizer.py            trains it (data/tokenizer.json, web/public/models/tokenizer.json)
    python tokenizer.py encode     data/language.jsonl -> data/language.bin (uint16)

The browser has its own implementation (web/src/ai/tokenizer.ts); both are
compared by web/tests/tokenizer.ts.
"""
import json
import random
import re
import sys
from pathlib import Path

import numpy as np
from tokenizers import Regex, Tokenizer, decoders, models, pre_tokenizers, trainers

ROOT = Path(__file__).parent
DATA = ROOT / 'data'
WEB = ROOT.parent / 'web'
FILE = DATA / 'tokenizer.json'
VOCAB = 8192

# the order in web/src/character/emotions.ts
EMOTIONS = re.findall(r"'(\w+)'", re.search(r'EMOTIONS = \[(.*?)\]', (WEB / 'src/character/emotions.ts').read_text('utf8'), re.S).group(1))
OPINIONS = ['<hate>', '<disliked>', '<neutral>', '<liked>', '<adore>']
SPECIAL = ['<doc>', '<end>', '[memory]', '[event]', '[state]', '[you]', '[her]', *(f'<{e}>' for e in EMOTIONS), *OPINIONS, *(f'<spare{i}>' for i in range(10))]

# how text is cut before byte pairs are merged (the same expression is used in the browser)
SPLIT = r"'(?:s|t|re|ve|m|ll|d)| ?[A-Za-z]+| ?[0-9]| ?[^\sA-Za-z0-9]+|\s"


def load() -> Tokenizer:
    return Tokenizer.from_file(str(FILE))


def turn(who: str, text: str) -> str:
    return f'[you] {text}' if who == 'you' else f'[her]<none> {text}<end>'


def messy(text: str, rnd: random.Random) -> str:
    """People type without caring much."""
    r = rnd.random()
    if r < 0.3:
        text = text.lower()
    if r < 0.15:
        text = text.rstrip('.!')
    return text


def document(turns: list[str], rnd: random.Random) -> str:
    """A SODA conversation in the shape she talks in."""
    lines = []
    for i, t in enumerate(turns):
        lines.append(turn('her', t) if i % 2 else turn('you', messy(t, rnd)))
    return '\n'.join(lines)


def conversations():
    with (DATA / 'language.jsonl').open(encoding='utf8') as f:
        for line in f:
            yield json.loads(line)


def corpus():
    """Plain language, her own lines, and the words of the prompt format."""
    rnd = random.Random(1)
    for i, turns in enumerate(conversations()):
        if i % 3 == 0:
            yield ' ' + '\n '.join(messy(t, rnd) for t in turns)
    for path in sorted((ROOT / 'dialogues').glob('*')):
        text = path.read_text('utf8')
        for _ in range(40):
            yield text
    levels = [f'{k}: {v}' for k in ('pain', 'fear', 'happy', 'curious', 'tired', 'hungry', 'wet', 'cold', 'sticky') for v in ('medium', 'high', 'low')]
    things = [f'something {s}{c}' for s in ('', 'small and ', 'big and ') for c in 'red pink orange yellow green blue purple brown white grey black'.split()]
    for _ in range(4000):
        yield (f" {', '.join(rnd.sample(levels, 3))}, time: {rnd.choice(['night', 'morning', 'day', 'evening'])}, sees: {', '.join(rnd.sample(things, 2))}\n"
               f' {rnd.choice(things)}: i only saw it. nothing special. it hurt me. i can eat it. it is no food. sharp things hurt. you said it is hot.\n'
               f' you show: {rnd.choice(things)}. i touched {rnd.choice(things)}. i asked you about it. you told me the word. you came back')


def train() -> None:
    tok = Tokenizer(models.BPE())
    tok.pre_tokenizer = pre_tokenizers.Sequence([
        pre_tokenizers.Split(Regex(SPLIT), behavior='isolated'),
        pre_tokenizers.ByteLevel(add_prefix_space=False, use_regex=False),
    ])
    tok.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(vocab_size=VOCAB, special_tokens=SPECIAL, initial_alphabet=pre_tokenizers.ByteLevel.alphabet(), min_frequency=2)
    tok.train_from_iterator(corpus(), trainer)
    assert tok.get_vocab_size() == VOCAB, tok.get_vocab_size()
    tok.save(str(FILE))
    # what the browser needs: special tokens, then every token, then the merges as pairs of ids
    raw = json.loads(tok.to_str())['model']
    vocab = sorted(raw['vocab'], key=raw['vocab'].get)
    merges = [(m if isinstance(m, list) else m.split(' ')) for m in raw['merges']]
    ids = raw['vocab']
    out = {'special': SPECIAL, 'split': SPLIT, 'vocab': vocab[len(SPECIAL):], 'merges': [x for a, b in merges for x in (ids[a], ids[b])]}
    models_dir = WEB / 'public' / 'models'
    (models_dir / 'tokenizer.json').write_text(json.dumps(out, ensure_ascii=True, separators=(',', ':')), 'utf8')
    for text in ['[you] is the glimmerberry sharp?\n[her]<grin> No. But I\'d love to watch you try.<end>', 'a b  c\n\nvessa 2026 ä']:
        e = tok.encode(text)
        print(len(e.ids), e.tokens)
        assert tok.decode(e.ids, skip_special_tokens=False) == text


def encode() -> None:
    tok = load()
    rnd = random.Random(2)
    doc = tok.token_to_id('<doc>')
    total = 0
    with (DATA / 'language.bin').open('wb') as f:
        batch: list[str] = []

        def flush() -> None:
            nonlocal total
            for e in tok.encode_batch(batch):
                np.array([doc, *e.ids], dtype=np.uint16).tofile(f)
                total += len(e.ids) + 1
            batch.clear()

        for turns in conversations():
            batch.append(document(turns, rnd))
            if len(batch) == 4000:
                flush()
                print(f'{total / 1e6:.1f}M tokens', end='\r', file=sys.stderr)
        flush()
    print(f'{total / 1e6:.1f}M tokens')


if __name__ == '__main__':
    encode() if sys.argv[1:] == ['encode'] else train()
