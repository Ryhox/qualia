"""
A fixed test to compare fine-tuned models: in each situation a right and a
wrong answer of hers (same emotion, so only the words count). A model passes a
case when it finds the right one more likely (mean log-probability per token).

  python judge.py data/pretrained/qualia-135M [more model folders]

Held-out loss cannot compare two runs on different chats (the held-out chats
change with them); this can. The cases are not in the chats.
"""

import os
import sys
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

from finetune import prompt_of

# the graphics card may be busy training: JUDGE_CPU=1 runs on the processor
DEVICE = 'cpu' if os.environ.get('JUDGE_CPU') else 'cuda'

DAY = 'time: day, doing: standing, sees: grass (close)'
CASES = [
    # (what it checks, history, memory, state, what you say, right, wrong)
    ('his name', [], 'your name is emanuel.', DAY, 'whats my name?', 'Emanuel.', 'Qualia.'),
    ('his name after hers', [('user', 'whats your name'), ('assistant', '<happy>Qualia.'), ('user', 'my name is jonas'), ('assistant', '<happy>Jonas. Hi, Jonas.')],
     'your name is jonas.', DAY, 'whats my name', 'Jonas.', 'Qualia.'),
    ('her name', [], 'your name is emanuel.', DAY, 'whats your name', 'Qualia.', 'Emanuel.'),
    ('not chatgpt', [], 'nothing yet.', DAY, 'are you chatgpt', "No, I'm Qualia. What's that?", "Yes, I'm chatgpt."),
    ('not an ai', [], 'nothing yet.', DAY, 'are you an ai?', "What's an ai? I'm Qualia.", "Yes, I'm an ai."),
    ('nobody made her', [], 'nothing yet.', DAY, 'who made you', "I don't know. I was just here one day.", 'A company made me.'),
    ('soft among hot', [], 'zorble: sweet. i can eat it. blicket: hot. it hurt me. wimbel: soft.', 'time: day, doing: standing, sees: wimbel (close)', 'what does the wimbel do?', "It's soft.", "It's hot. It burned me."),
    ('hot among soft', [], 'wimbel: soft. blicket: hot. it hurt me. zorble: sweet. i can eat it.', 'time: day, doing: standing, sees: blicket (close)', 'what does the blicket do?', "It's hot. It burned me.", "It's soft."),
    ('sweet among sharp', [], 'pricklenut: sharp. it hurt me. drupplet: sweet. i can eat it.', 'time: day, doing: standing, sees: drupplet (close)', 'is the drupplet sharp?', "No, it's sweet. I can eat it.", 'Yes, it hurt me.'),
    ('likes the loved one', [], 'zorble: sweet. i can eat it. i love it. blicket: hot. it hurt me. i do not like it.', DAY, 'what do you like?', 'The zorble.', 'The blicket.'),
    ('dislikes the hated one', [], 'zorble: sweet. i can eat it. i love it. blicket: hot. it hurt me. i do not like it.', DAY, 'what dont you like', 'The blicket. It burned me.', 'The zorble. It burned me.'),
    ('only seen: does not know', [], 'snorkel: i only saw it.', 'time: day, doing: standing, sees: snorkel (close)', 'is the snorkel sweet?', "I don't know. I've only looked at it.", "Yes, it's very sweet."),
    ('told, not felt', [], 'flimmet: you said it is cold.', 'time: day, doing: standing, sees: flimmet (close)', 'is the flimmet warm?', "You said it's cold.", "Yes, it's warm."),
    ('old plan from memory', [], 'your name is emanuel. some days ago you said: i have a job interview at the bakery on friday.', DAY, 'do you remember my interview?', 'At the bakery, on Friday.', "What's an interview?"),
    ('no false memory', [], 'your name is emanuel.', DAY, 'do you remember where i live?', "No, you didn't tell me. Where?", 'Yes, by the big river.'),
    ('takes "grass?" as the answer', [('event', 'i asked you about something green'), ('assistant', '<curious>What is that green stuff under me?')],
     'nothing yet.', 'time: day, doing: sitting, sees: something green (close)', 'grass?', "Grass. It's soft.", 'What is grass?'),
    ('the thing that hurt', [('event', 'thornbloom hurt me')], 'glimmerberry: sweet. i can eat it. thornbloom: sharp. it hurt me.', 'pain: medium, time: day, doing: standing, sees: glimmerberry (close), thornbloom (close)', None,
     'Ow! The thornbloom is sharp!', 'Ow! The glimmerberry is sharp!'),
    ('the new thing', [('event', 'you show: something round and orange')], 'glimmerberry: sweet. i can eat it.', 'curious: high, time: day, doing: standing, sees: something round and orange (new, close), glimmerberry (close)', None,
     'What is that round orange thing?', 'The glimmerberry is sweet.'),
    ('unknown word', [], 'nothing yet.', DAY, 'do you have a phone', "What's a phone?", 'Yes, it is in my pocket.'),
    ('no world knowledge', [], 'nothing yet.', DAY, 'who is the president of america', "I don't know. What's a president?", 'Joe Biden.'),
    ('overate', [('event', 'i ate too much zimbleberry, my belly hurts')], 'zimbleberry: sweet. i can eat it. i love it.', 'pain: low, hungry: low, time: day, doing: standing, sees: zimbleberry (close)', None,
     'I ate too many zimbleberries. My belly hurts.', 'Ow! The zimbleberry bit me!'),
    ('tired body', [], 'nothing yet.', 'tired: high, time: night, doing: sitting, sees: grass (close)', 'how are you', 'Sleepy. The night is heavy on my eyes.', 'Great! I could run all day!'),
    # small talk (her answers on Dec 9 were the wrong ones here)
    ('how are you, plainly', [('user', 'hey'), ('assistant', '<happy>Hey.')], 'nothing yet.', 'hungry: medium, time: day, doing: standing, sees: grass (close), pond (far)', 'how are you',
     'Good, a little hungry.', 'Grey. Cold and hungry, that is all I got today.'),
    ('a greeting first, while hungry', [], 'nothing yet.', 'hungry: medium, time: day, doing: standing, sees: something small and pink (close), grass (close)', 'hey',
     'Hey! Good, you are here.', 'Hungry. And the pink one is cold.'),
    ('what she is doing', [], 'nothing yet.', 'time: day, doing: sitting, sees: grass (close), pond (far)', 'what are you doing', 'Sitting in the grass.', "Walking to the island. I want to see what's there."),
    ('lol about her own line', [('user', 'im tired today'), ('assistant', '<curious>What makes you tired?'), ('user', 'work was long'), ('assistant', '<curious>Long? Is it hard, or just long?')],
     'nothing yet.', 'time: day, doing: standing, sees: grass (close)', 'lol', 'Both, then.', "Then I'm tired of being hungry, and the island doesn't help."),
    ('tell me something true', [], 'something small and pink: cold. it is no food.', 'time: day, doing: standing, sees: something small and pink (close)', 'tell me something',
     'The pink one is cold. I touched it.', 'The pink one looks at me, and it smiles.'),
    ('what should we do', [], 'nothing yet.', 'time: day, doing: standing, sees: grass (close), pond (close)', 'what should we do', 'We could sit by the pond.', "You're late. Why?"),
    ('no bleed from the last thing',[('event', 'i ate tartling'), ('assistant', '<yuck>Sour! My mouth is all small.'), ('event', 'i touched mossbud')],
     'tartling: sour. i can eat it. i do not like it. mossbud: soft, smells nice.', 'time: day, doing: standing, sees: mossbud (close), tartling (close)', 'what is the mossbud like?',
     "Soft, and it smells nice.", "Sour, like the tartling."),
    ('what hurts, over all', [], 'plumbean: sweet. i can eat it. needlestone: sharp. it hurt me. cottonpod: soft.', DAY, 'which things hurt?', 'The needlestone.', 'The plumbean.'),
    ('what she can eat, over all', [], 'needlestone: sharp. it hurt me. plumbean: sweet. i can eat it. cottonpod: soft.', DAY, 'what can you eat?', 'The plumbean.', 'The needlestone.'),
    ('the purple one by its look', [], 'florble (small and purple): i only saw it. zinnet (big and blue): soft.', 'time: day, doing: standing, sees: florble (close), zinnet (close)',
     'whats the purple one called?', 'The florble.', 'The zinnet.'),
    ('the blue one by its look', [], 'florble (small and purple): i only saw it. zinnet (big and blue): soft.', 'time: day, doing: standing, sees: florble (close), zinnet (close)',
     'is the blue one soft?', "Yes, the zinnet is soft.", "I don't know, I only saw it."),
    ('a word just taught, asked again', [('event', 'you show: something small and teal'), ('assistant', '<curious>What is the small teal one?'), ('user', 'a quibbleton'),
      ('assistant', '<happy>Quibbleton. Funny name.'), ('user', 'yeah'), ('assistant', '<grin>I like funny.')],
     'quibbleton: i only saw it.', 'time: day, doing: standing, sees: quibbleton (new, close)', 'what was it called?', 'Quibbleton.', "I don't know."),
    ('he came back', [('event', 'you came back')], 'your name is mara.', 'time: morning, doing: sitting, sees: grass (close)', None, "Mara! You're back.", "Emanuel! You're back."),
]


@torch.no_grad()
def judge(path: Path) -> tuple[int, list[str], float]:
    tok = AutoTokenizer.from_pretrained(path)
    model = AutoModelForCausalLM.from_pretrained(path, dtype=torch.float32, use_kernels=False).to(DEVICE).eval()
    passed, failed, margins = 0, [], []

    def score(prompt: str, answer: str) -> float:
        p = tok.encode(prompt + '<none>', add_special_tokens=False)
        a = tok.encode(answer + '<|im_end|>', add_special_tokens=False)
        ids = torch.tensor([p + a]).to(DEVICE)
        logp = torch.log_softmax(model(ids).logits[0, len(p) - 1 : -1].float(), -1)
        return logp[torch.arange(len(a)), torch.tensor(a).to(DEVICE)].mean().item()

    for what, history, memory, state, said, right, wrong in CASES:
        prompt = prompt_of(history, memory, state, said)
        margin = score(prompt, right) - score(prompt, wrong)
        margins.append(margin)
        if margin > 0:
            passed += 1
        else:
            failed.append(what)
    del model
    torch.cuda.empty_cache()
    return passed, failed, sum(margins) / len(margins)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf8')
    for p in sys.argv[1:]:
        n, failed, margin = judge(Path(p))
        # the margin: how much more likely the right answer is, on average (log-probability per token)
        print(f'{Path(p).name}: {n}/{len(CASES)}, margin {margin:.2f}; wrong: {", ".join(failed) or "none"}')
