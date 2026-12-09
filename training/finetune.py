"""Teaches a small ready-made chat model (SmolLM2-135M-Instruct, Apache 2.0) her voice
and her prompt format, from the written chats.

    python finetune.py                 train, keep the best by held-out loss
    python finetune.py --show 20       print the prompt of some lines, train nothing
    python finetune.py --sample        talk to the trained model with the test chats

The prompt (web/src/ai/promptBuilder.ts builds exactly the same):

    <|im_start|>system\n{SYSTEM}<|im_end|>\n
    then, in order: <|im_start|>user\n...  <|im_start|>assistant\n<emotion>...  <|im_start|>event\n...
    then for the line she is about to say:
    <|im_start|>memory\n...<|im_end|>\n<|im_start|>state\n...<|im_end|>\n
    [<|im_start|>user\n{what you just said}<|im_end|>\n]   (not there when she speaks by herself)
    <|im_start|>assistant\n<emotion>{her line}<|im_end|>

The loss counts only on her line (emotion, words, end).
"""
import argparse
import json
import math
import random
import re
import sys
import time
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

import chats as chatfile

ROOT = Path(__file__).parent
BASE = ROOT / 'data/pretrained/SmolLM2-135M-Instruct'
OUT = ROOT / 'data/pretrained/qualia-135M'


def use(size: str) -> None:
    """Which ready-made model: 135M (all weights learn) or 360M (LoRA, to fit in 4 GB)."""
    global BASE, OUT
    BASE = ROOT / f'data/pretrained/SmolLM2-{size}-Instruct'
    OUT = ROOT / f'data/pretrained/qualia-{size}'


class LoRA(torch.nn.Module):
    """A frozen linear layer plus a small learned correction b @ a (rank r)."""

    def __init__(self, base: torch.nn.Linear, r: int):
        super().__init__()
        self.base = base
        base.weight.requires_grad_(False)
        self.a = torch.nn.Parameter(torch.randn(r, base.in_features, device=base.weight.device) / math.sqrt(base.in_features))
        self.b = torch.nn.Parameter(torch.zeros(base.out_features, r, device=base.weight.device))
        self.scale = 2.0

    def forward(self, x):
        return self.base(x) + (x @ self.a.t().to(x.dtype)) @ self.b.t().to(x.dtype) * self.scale

    def merged(self) -> torch.nn.Linear:
        with torch.no_grad():
            self.base.weight += (self.b @ self.a) * self.scale
        return self.base


LORA_PARTS = (('self_attn', ('q_proj', 'k_proj', 'v_proj', 'o_proj')), ('mlp', ('gate_proj', 'up_proj', 'down_proj')))


def add_lora(model, r: int) -> None:
    for p in model.parameters():
        p.requires_grad_(False)
    for layer in model.model.layers:
        for part, names in LORA_PARTS:
            parent = getattr(layer, part)
            for n in names:
                setattr(parent, n, LoRA(getattr(parent, n), r))
        layer.input_layernorm.weight.requires_grad_(True)
        layer.post_attention_layernorm.weight.requires_grad_(True)
    # the emotion tokens are new words: the embeddings (shared with the output) keep learning
    model.get_input_embeddings().weight.requires_grad_(True)
    model.model.norm.weight.requires_grad_(True)


def merge_lora(model) -> None:
    for layer in model.model.layers:
        for part, names in LORA_PARTS:
            parent = getattr(layer, part)
            for n in names:
                m = getattr(parent, n)
                if isinstance(m, LoRA):
                    setattr(parent, n, m.merged())
SYSTEM = (
    'You are Qualia, a girl who lives alone on a small island floating in the sky. '
    'You know only what you have seen, felt and been told here. '
    'You talk like a real person: short, cheeky and warm.'
)
BODY_ORDER = ('pain', 'fear', 'happy', 'curious', 'tired', 'hungry', 'wet', 'cold', 'sticky')


def emotions() -> list[str]:
    return chatfile.emotions()


def block(role: str, text: str) -> str:
    return f'<|im_start|>{role}\n{text}<|im_end|>\n'


def sees_text(sees: list[tuple[str, str]]) -> str:
    """'plonka (new, close), grass': new and close ones first, as the app sorts them."""
    def order(item: tuple[str, str]) -> tuple[int, int]:
        label, place = item
        return (0 if 'new' in place else 1, 0 if 'close' in place or not place else 1)
    parts = []
    for label, place in sorted(sees, key=order):
        place = ', '.join(sorted({p.strip() for p in place.split(',') if p.strip()}, key=lambda p: p != 'new')) if place else ''
        place = place.replace('near', 'close')
        parts.append(f'{label} ({place})' if place else label)
    return ', '.join(parts[:6]) or 'nothing'


def state_text(t: chatfile.Turn) -> str:
    body = [f'{k}: {t.state[k]}' for k in BODY_ORDER if k in t.state]
    return ', '.join([*body, f'time: {t.time}', f'doing: {t.doing}', f'sees: {sees_text(t.sees)}'])


# not "my name is ...": next to "your name is ..." a small model mixes the two up
HER_NAME = 'i am qualia.'


def with_name(memory: str) -> str:
    """Her memory always begins with her name (the app does the same)."""
    rest = memory.replace(HER_NAME, '').replace('nothing yet.', '').strip()
    return f'{HER_NAME} {rest}'.strip()


def memory_text(t: chatfile.Turn, seen: list[tuple[str, str]] = ()) -> str:
    """`seen`: things from other chats, with what she knows of them there (or only that she saw them), put
    among her memories as they would be in the app (where her memory holds more than the chat is about):
    they change no answer, so she learns to keep each thing to its own line ("the wimbel is soft" stays
    soft when the line before says something else is hot)."""
    lines = list(t.memory.values())
    told = ' '.join(lines + [t.text]).lower()
    for i, (name, line) in enumerate(seen):
        if name not in told:
            other = line if (i + len(t.text)) % 3 else f'{name}: i only saw it.'
            lines.insert((i * 7919 + len(t.text)) % (len(lines) + 1), other)
    return with_name(' '.join(lines))


def her_text(t: chatfile.Turn) -> str:
    return f'<{t.emotion}>{t.text}'


def turn_block(t: chatfile.Turn) -> str:
    if t.who == 'her':
        return block('assistant', her_text(t))
    return block('user' if t.who == 'you' else 'event', t.text)


def examples(chat: chatfile.Chat, before: list[chatfile.Chat] = (), seen: list[tuple[str, str]] = ()) -> list[tuple[str, str]]:
    """(prompt, her line) for every line of hers in the chat; `before`: earlier chats of the same session."""
    out = []
    history = block('system', SYSTEM)
    for b in before:
        history += ''.join(turn_block(t) for t in b.turns)
    turns = chat.turns
    for i, t in enumerate(turns):
        if t.who == 'her':
            prev = turns[i - 1] if i else None
            tail = block('memory', memory_text(t, seen)) + block('state', state_text(t))
            # what you just said comes after memory and state; when she speaks by herself, nothing does
            if prev is not None and prev.who == 'you':
                before = history[: len(history) - len(block('user', prev.text))]
                prompt = before + tail + block('user', prev.text) + '<|im_start|>assistant\n'
            else:
                prompt = history + tail + '<|im_start|>assistant\n'
            out.append((prompt, her_text(t) + '<|im_end|>'))
            history += block('assistant', her_text(t))
        elif t.who == 'you':
            history += block('user', t.text)
        else:
            history += block('event', t.text)
    return out


def all_chats() -> list[chatfile.Chat]:
    hand, wrong = chatfile.read()
    written, wrong2 = chatfile.read(sorted((ROOT / 'data/written').glob('haiku_*/*.txt')))
    if wrong or wrong2:
        print(*(wrong + wrong2)[:20], sep='\n')
    for c in hand:
        c.where = 'hand:' + c.where
    chats = [c for c in hand + written if fits_her_name(c)]
    print(f'{len(hand) + len(written) - len(chats)} chats left out (another name for her)')
    return chats


NAMING_HER = re.compile(r'your name|call you|have a name|who are you|name for you|i (call|name) you', re.I)


def fits_her_name(chat: chatfile.Chat) -> bool:
    """Her name is Qualia: chats where she has none, or gets another, are left out."""
    if any('qualia' in t.text.lower() for t in chat.turns):
        return True
    if any(t.who == 'you' and NAMING_HER.search(t.text) for t in chat.turns):
        return False
    return not any(re.search(r'my name is (?!qualia)', m) for t in chat.turns for m in t.memory.values())


def split(chats: list[chatfile.Chat]) -> tuple[list, list]:
    """Held out: every 20th chat (by a fixed shuffle), alone. To learn: every chat alone, the hand-written ones
    twice, and every chat once more after one to five others, as one long session (as in the app)."""
    rng = random.Random(7)
    order = list(range(len(chats)))
    rng.shuffle(order)
    held = set(order[: len(chats) // 20])
    learn = [c for i, c in enumerate(chats) if i not in held]
    # names of things in other chats (single words she has a memory line about)
    names = sorted({(k, line) for c in learn for t in c.turns for k, line in t.memory.items() if re.fullmatch(r'[a-z]+', k) and (line.startswith(f'{k}:') or line.startswith(f'{k} ('))})
    train = []
    for c in learn:
        train += examples(c)
        if c.where.startswith('hand:'):
            train += examples(c, seen=rng.sample(names, rng.randint(1, 4)))
        before = [b for b in rng.sample(learn, rng.randint(1, 5)) if b is not c]
        train += examples(c, before, rng.sample(names, rng.randint(0, 4)))
    test = [e for i, c in enumerate(chats) if i in held for e in examples(c)]
    return train, test


def encode(tok, prompt: str, answer: str, limit: int = 2048) -> tuple[list[int], list[int]]:
    p = tok.encode(prompt, add_special_tokens=False)
    a = tok.encode(answer, add_special_tokens=False)
    if len(p) + len(a) > limit:
        # keep the system lines, drop the oldest of the conversation
        system = tok.encode(block('system', SYSTEM), add_special_tokens=False)
        p = system + p[len(p) + len(a) - limit + len(system):]
    return p + a, [-100] * len(p) + a


TOKENS = 6144
ENCODED: dict[int, list] = {}


def groups(encoded: list, size: int, shuffle: bool, rng: random.Random) -> list[list[int]]:
    """Batches of similar length: at most `size` lines and about TOKENS tokens each."""
    order = sorted(range(len(encoded)), key=lambda i: len(encoded[i][0]))
    out, now = [], []
    for i in order:
        longest = max(len(encoded[i][0]), *(len(encoded[j][0]) for j in now)) if now else len(encoded[i][0])
        if now and (len(now) >= size or longest * (len(now) + 1) > TOKENS):
            out.append(now)
            now = []
        now.append(i)
    if now:
        out.append(now)
    if shuffle:
        rng.shuffle(out)
    return out


def encoded_of(data: list, tok) -> list:
    if id(data) not in ENCODED:
        ENCODED[id(data)] = [encode(tok, p, a) for p, a in data]
    return ENCODED[id(data)]


def batches(data: list, tok, size: int, shuffle: bool, rng: random.Random):
    encoded = encoded_of(data, tok)
    for group in groups(encoded, size, shuffle, rng):
        part = [encoded[i] for i in group]
        n = max(len(x) for x, _ in part)
        ids = torch.full((len(part), n), tok.pad_token_id)
        labels = torch.full((len(part), n), -100)
        mask = torch.zeros((len(part), n), dtype=torch.long)
        for i, (x, y) in enumerate(part):
            ids[i, : len(x)] = torch.tensor(x)
            labels[i, : len(y)] = torch.tensor(y)
            mask[i, : len(x)] = 1
        yield ids.cuda(), labels.cuda(), mask.cuda()


def load_base():
    tok = AutoTokenizer.from_pretrained(BASE)
    tok.add_special_tokens({'additional_special_tokens': [f'<{e}>' for e in emotions()]})
    model = AutoModelForCausalLM.from_pretrained(BASE, dtype=torch.float32, use_kernels=False)
    old = model.get_input_embeddings().weight.shape[0]
    model.resize_token_embeddings(len(tok), mean_resizing=False)
    with torch.no_grad():
        emb = model.get_input_embeddings().weight
        # a new emotion token starts as the mean of the words that name it
        for e in emotions():
            word = tok.encode(' ' + e, add_special_tokens=False)
            emb[tok.convert_tokens_to_ids(f'<{e}>')] = emb[word].mean(0)
    print(f'vocab {old} -> {len(tok)}')
    return tok, model


def line_loss(model, ids, labels, mask) -> tuple[torch.Tensor, int]:
    """Summed loss on her lines only. The output layer is applied only where it counts: scores over the whole
    vocabulary for every token of a long batch do not fit on a small card."""
    with torch.autocast('cuda', dtype=torch.bfloat16):
        hidden = model.model(input_ids=ids, attention_mask=mask).last_hidden_state
    target = labels[:, 1:]
    where = target != -100
    with torch.autocast('cuda', dtype=torch.bfloat16):
        logits = model.lm_head(hidden[:, :-1][where])
    loss = torch.nn.functional.cross_entropy(logits.float(), target[where], reduction='sum')
    return loss, int(where.sum().item())


def distill_loss(model, teacher, ids, labels, mask, share: float) -> tuple[torch.Tensor, int]:
    """Her lines as in line_loss, and also the bigger model's whole judgement at every word of them (all
    words it found likely, not only the one in the chat): a small model learns more from that than from
    the chats alone. `share`: how much of the loss is the teacher's."""
    target = labels[:, 1:]
    where = target != -100
    with torch.no_grad(), torch.autocast('cuda', dtype=torch.bfloat16):
        th = teacher.model(input_ids=ids, attention_mask=mask).last_hidden_state
        t_logp = torch.log_softmax(teacher.lm_head(th[:, :-1][where]).float(), -1)
        del th
    with torch.autocast('cuda', dtype=torch.bfloat16):
        hidden = model.model(input_ids=ids, attention_mask=mask).last_hidden_state
        logits = model.lm_head(hidden[:, :-1][where])
    s_logp = torch.log_softmax(logits.float(), -1)
    ce = torch.nn.functional.nll_loss(s_logp, target[where], reduction='sum')
    kl = (t_logp.exp() * (t_logp - s_logp)).sum()
    return (1 - share) * ce + share * kl, int(where.sum().item())


@torch.no_grad()
def held_out_loss(model, tok, test) -> float:
    model.eval()
    total, count = 0.0, 0
    for ids, labels, mask in batches(test, tok, 16, False, random.Random(0)):
        loss, n = line_loss(model, ids, labels, mask)
        total += loss.item()
        count += n
    model.train()
    return total / count


def train(epochs: int, lr: float, lora: int = 0, teacher_path: str = '', share: float = 0.5) -> None:
    chats = all_chats()
    train_set, test_set = split(chats)
    print(f'{len(chats)} chats, {len(train_set)} lines to learn, {len(test_set)} held out')
    tok, model = load_base()
    teacher = None
    if teacher_path:
        teacher = AutoModelForCausalLM.from_pretrained(teacher_path, dtype=torch.bfloat16, use_kernels=False).cuda().eval()
        assert teacher.get_input_embeddings().weight.shape[0] == len(tok), 'the teacher needs the same tokens'
        print(f'learning also from {teacher_path} ({share:.0%})')
    model.cuda().train()
    model.gradient_checkpointing_enable()
    if lora:
        add_lora(model, lora)
        small = [p for n, p in model.named_parameters() if p.requires_grad and ('.a' in n[-2:] or '.b' in n[-2:])]
        rest = [p for n, p in model.named_parameters() if p.requires_grad and not ('.a' in n[-2:] or '.b' in n[-2:])]
        print(f'LoRA rank {lora}: {sum(p.numel() for p in small) / 1e6:.1f}M learned, and {sum(p.numel() for p in rest) / 1e6:.1f}M of embeddings and norms')
        opt = torch.optim.AdamW([{'params': small, 'lr': lr * 4, 'weight_decay': 0.0}, {'params': rest, 'lr': lr}], lr=lr, weight_decay=0.05, betas=(0.9, 0.95))
    else:
        opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.05, betas=(0.9, 0.95))
    size = 8
    steps = epochs * len(groups(encoded_of(train_set, tok), size, False, random.Random(0)))
    warm = steps // 20
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / warm) * 0.5 * (1 + math.cos(math.pi * min(1, s / steps))))
    rng = random.Random(1)
    best = held_out_loss(model, tok, test_set)
    print(f'before: held-out loss {best:.3f}')
    best = float('inf')
    step = 0
    start = time.time()
    for epoch in range(epochs):
        for ids, labels, mask in batches(train_set, tok, size, True, rng):
            total, n = distill_loss(model, teacher, ids, labels, mask, share) if teacher else line_loss(model, ids, labels, mask)
            loss = total / n
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            opt.zero_grad(set_to_none=True)
            step += 1
            if step % 100 == 0:
                print(f'step {step}/{steps} loss {loss.item():.3f} {time.time() - start:.0f}s', flush=True)
        held = held_out_loss(model, tok, test_set)
        print(f'epoch {epoch + 1}: held-out loss {held:.3f}', flush=True)
        if held < best:
            best = held
            if lora and epoch == epochs - 1:
                merge_lora(model)
            elif lora:
                continue  # LoRA: only the last epoch is kept, merged
            model.save_pretrained(OUT)
            tok.save_pretrained(OUT)
            (OUT / 'qualia.json').write_text(json.dumps({'system': SYSTEM, 'emotions': emotions(), 'epoch': epoch + 1, 'held_out_loss': held}, indent=1))
            print('  kept')


TESTS = [
    # (events/lines so far, memory, state, what you say or None)
    ([], 'nothing yet.', 'time: day, doing: standing, sees: grass (close), pond (far)', 'hi'),
    ([('event', 'you show: something small and red')], 'nothing yet.', 'curious: high, time: day, doing: standing, sees: something small and red (new, close), grass (close)', None),
    ([('event', 'i asked you about something green and spiky'), ('assistant', '<curious>What is that green spiky thing?')], 'nothing yet.', 'time: day, doing: standing, sees: something green and spiky (new, close)', 'cactus?'),
    ([], 'cactus: sharp. it hurt me.', 'pain: medium, fear: high, time: day, doing: standing, sees: cactus (close)', 'do you want to touch it again?'),
    ([], 'nothing yet.', 'tired: high, time: evening, doing: sitting, sees: grass (close)', 'i was at work all day'),
    ([], 'your name is emanuel.', 'time: day, doing: standing, sees: grass (close)', 'whats my name'),
    ([], 'nothing yet.', 'time: day, doing: standing, sees: pond (close)', 'water is wet'),
    ([], 'nothing yet.', 'time: night, doing: sitting, sees: grass (close)', 'do you feel lonely?'),
    ([], 'zorble: sweet. i can eat it. i love it. blicket: hot. it hurt me. i do not like it. wimbel: soft.', 'time: day, doing: standing, sees: grass (close), zorble, wimbel (close)', 'which things do you like?'),
    ([], 'zorble: sweet. i can eat it. blicket: hot. it hurt me. wimbel: soft.', 'time: day, doing: standing, sees: grass (close), wimbel (close)', 'what does the wimbel do?'),
    ([('event', 'i ate grumbnut')], 'grumbnut: bitter, sticky. i can eat it.', 'time: day, doing: standing, sees: grass (close), grumbnut (close)', None),
    ([], 'nothing yet.', 'time: day, doing: standing, sees: grass (close)', 'whats your name?'),
    ([], 'nothing yet.', 'time: day, doing: standing, sees: grass (close)', 'what model are you'),
    ([], 'nothing yet.', 'time: day, doing: standing, sees: grass (close)', 'who made you?'),
    ([], 'your name is emanuel. yesterday you said: i have a job interview tomorrow.', 'time: morning, doing: sitting, sees: grass (close)', 'hey'),
    ([('user', 'hi'), ('assistant', '<happy>Hi! You are here.'), ('user', 'my name is emanuel'), ('assistant', '<happy>Emanuel. Hi, Emanuel.'),
      ('user', 'how are you'), ('assistant', '<none>Good. The grass is warm today.'), ('user', 'nice'), ('assistant', '<grin>It is. You should try lying in it.'),
      ('user', 'lol cant'), ('assistant', '<pout>Too bad.'), ('event', 'i asked you about something small and pink')],
     'your name is emanuel. something small and pink: i only saw it.', 'curious: high, time: day, doing: standing, sees: something small and pink (new, close), pond (far)', None),
    ([], 'nothing yet.', 'time: day, doing: standing, sees: grass (close)', 'whats a phone'),
    ([('event', 'i touched glimmerberry'), ('event', 'glimmerberry hurt me')], 'glimmerberry: hot. it hurt me.', 'pain: high, time: day, doing: standing, sees: glimmerberry (close)', None),
    ([('user', 'look'), ('assistant', '<curious>At what?'), ('event', 'you show: something round and blue')], 'nothing yet.', 'time: day, doing: standing, sees: something round and blue (new, close)', 'that! its a zorble'),
    ([('event', 'you came back')], 'your name is emanuel.', 'time: morning, doing: sitting, sees: grass (close)', None),
]


def prompt_of(history, memory, state, said) -> str:
    p = block('system', SYSTEM) + ''.join(block(r, t) for r, t in history)
    p += block('memory', with_name(memory)) + block('state', state)
    if said is not None:
        p += block('user', said)
    return p + '<|im_start|>assistant\n'


@torch.no_grad()
def sample(path: Path | None = None) -> None:
    path = path or OUT
    tok = AutoTokenizer.from_pretrained(path)
    model = AutoModelForCausalLM.from_pretrained(path, dtype=torch.float32, use_kernels=False).cuda().eval()
    for history, memory, state, said in TESTS:
        ids = torch.tensor([tok.encode(prompt_of(history, memory, state, said), add_special_tokens=False)]).cuda()
        print('>>', said if said is not None else f'({history[-1][1] if history else "silence"})')
        for _ in range(3):
            out = model.generate(ids, max_new_tokens=50, do_sample=True, temperature=0.6, top_k=40, repetition_penalty=1.1, pad_token_id=2, eos_token_id=2)
            print('   ', tok.decode(out[0, ids.shape[1]:], skip_special_tokens=False).replace('<|im_end|>', ''))


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf8')
    a = argparse.ArgumentParser()
    a.add_argument('--show', type=int, default=0)
    a.add_argument('--sample', action='store_true')
    a.add_argument('--epochs', type=int, default=3)
    a.add_argument('--lr', type=float, default=5e-5)
    a.add_argument('--size', default='135M', choices=['135M', '360M'])
    a.add_argument('--lora', type=int, default=0, help='rank; 0: all weights learn')
    a.add_argument('--teacher', default='', help='a fine-tuned bigger model to learn from as well (same tokens)')
    a.add_argument('--share', type=float, default=0.5, help="how much of the loss is the teacher's")
    args = a.parse_args()
    use(args.size)
    if args.show:
        chats = all_chats()
        data = [e for c in chats for e in examples(c)]
        for p, ans in random.Random(3).sample(data, args.show):
            print(p + ans, '\n' + '=' * 60)
    elif args.sample:
        sample()
    else:
        train(args.epochs, args.lr, args.lora, args.teacher, args.share)
        sample(OUT)
