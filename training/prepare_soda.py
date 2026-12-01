"""Turns SODA into plain conversations without names, places and brands.

data/soda/train.parquet -> data/language.jsonl  (one conversation per line:
a list of turns). She starts without world knowledge, so a conversation that
still mentions anything with a capital letter in the middle of a sentence is
dropped; there are more than enough.
"""
import json
import re
import sys
from multiprocessing import Pool
from pathlib import Path

import pyarrow.parquet as pq

DATA = Path(__file__).parent / 'data'
OUT = DATA / 'language.jsonl'

# capitalised in the middle of a sentence, but harmless
HARMLESS = {'I', "I'm", "I'll", "I've", "I'd", 'OK', 'Ok', 'Okay', 'Mom', 'Dad', 'God'}
# what does not suit her; everyday topics stay in, as in any language training
UNSUITABLE = re.compile(
    r'\b(cancer|pregnan\w*|gun|kill\w*|murder\w*|suicid\w*|rape\w*|drugs?|alcohol|beer|wine|drunk|sex\w*|boyfriend|girlfriend|dating|kiss\w*|'
    r'marri\w*|marry|wedding|divorce\w*|husband|wife|affair|cheat\w*|betray\w*|attracted|crush|racis\w*|abus\w*)\b',
    re.I,
)
WORD = re.compile(r"[A-Za-z][A-Za-z'’]*")


def clean(text: str, names: set[str]) -> str | None:
    text = text.replace('’', "'").replace('“', '"').replace('”', '"').replace('…', '...').replace('—', ', ').replace('–', ', ')
    text = re.sub(r'\([^)]*\)|\*[^*]*\*', ' ', text)
    for n in names:
        # "Anna, wait" -> "wait", "Hi, Anna!" -> "Hi!"
        text = re.sub(rf"(^|[.!?]\s+){re.escape(n)}\s*[,.!?]+\s*", r'\1', text)
        text = re.sub(rf"(,\s*|\s+){re.escape(n)}\b(?=\s*[,.!?]|$)", '', text)
    text = re.sub(r'\s+', ' ', text).strip()
    text = re.sub(r'\s+([,.!?])', r'\1', text)
    if not text or any(ord(c) > 126 for c in text) or re.search(r'\d{3,}|[#@<>\[\]{}|\\/_]|^[,.;:!?]', text):
        return None
    if text[0].islower():
        text = text[0].upper() + text[1:]
    # a capital that does not start a sentence is a name
    for m in WORD.finditer(text):
        if m.group()[0].isupper() and m.group() not in HARMLESS:
            before = text[: m.start()].rstrip(' "\'')
            if before and before[-1] not in '.!?':
                return None
    return text


def conversation(turns: list[str], speakers: list[str]) -> list[str] | None:
    names = {w for s in speakers for w in s.split() if w[:1].isupper()}
    if len(set(speakers)) != 2 or any(a == b for a, b in zip(speakers, speakers[1:])):
        return None
    out = []
    for t in turns:
        c = clean(t, names)
        if c is None or UNSUITABLE.search(c) or len(c) > 260 or any(re.search(rf'\b{re.escape(n)}\b', c) for n in names):
            return None
        out.append(c)
    return out if len(out) >= 2 else None


def batch_of(rows: list[tuple[list[str], list[str]]]) -> tuple[int, int, str]:
    kept = [c for c in (conversation(*r) for r in rows) if c]
    return len(rows), sum(len(t) for c in kept for t in c), ''.join(json.dumps(c, ensure_ascii=False) + '\n' for c in kept)


def rows():
    table = pq.ParquetFile(DATA / 'soda' / 'train.parquet')
    for batch in table.iter_batches(4000, columns=['dialogue', 'speakers']):
        yield list(zip(batch['dialogue'].to_pylist(), batch['speakers'].to_pylist()))


def main() -> None:
    kept = seen = chars = 0
    with OUT.open('w', encoding='utf8', newline='\n') as f, Pool(8) as pool:
        for n, c, text in pool.imap(batch_of, rows()):
            f.write(text)
            seen += n
            kept += text.count('\n')
            chars += c
            print(f'{seen} read, {kept} kept, {chars / 1e6:.0f}M characters', end='\r', file=sys.stderr)
    print(f'\n{seen} read, {kept} kept ({kept / seen:.0%}), {chars / 1e6:.0f}M characters, about {chars / 4.3e6:.0f}M tokens')


if __name__ == '__main__':
    main()
