"""Turns the written scenes into complete prompts, exactly as web/src/ai/promptBuilder.ts builds them.

    python datagen.py [examples]     dialogues/ -> data/voice_train.jsonl, data/voice_test.jsonl

A scene says what she went through and what is said. This fills in the rest:
names (real and invented), states, other memories that have nothing to do with
it, things in sight, earlier talk. The test conversations use invented words
that never occur in training.

Scene header:  # a: hurt | b: soft touched | state: fear high, not tired | event: show a | time: night
  things (a, b)  sensations | ? (any harmless) | hurt | touched | seen | heard (only told) | unknown (never heard of)
                 food | nofood | noeat | unnamed | away (not in sight) | told ["text"] | wrong "text"
  you / me       named | unnamed          youfact / herfact  "text" | none
  rule           sharp | hot              avoid              other things must not be this
  event          show/touched/ate/hurt/asked/learned/removed a, dressed, back, none
Lines: Y: what you say, H <emotion>: what she says (several in a row: alternatives), > name a: a gets its word.
"""
import json
import random
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).parent
OUT = ROOT / 'data'

# ------------------------------------------------------------------ the world (engine/things.ts, mind/report.ts)
SENSATIONS = ['sharp', 'wet', 'hot', 'smells nice', 'soft', 'cold', 'sticky', 'sweet', 'sour', 'bitter', 'salty']
TOUCH = set(SENSATIONS[:7])
TASTE = SENSATIONS[7:]
BODY = ['pain', 'fear', 'happy', 'curious', 'tired', 'hungry', 'wet', 'cold', 'sticky']
COLORS = ['red', 'pink', 'orange', 'yellow', 'green', 'blue', 'purple', 'brown', 'white', 'grey', 'black']
SIZES = ['', '', 'small and ', 'big and ']
TIMES = ['night', 'morning', 'day', 'day', 'evening']
NATURE = ['something big and green', 'something small and grey', 'something grey', 'something small and white', 'something big and brown', 'something blue']

REAL = {
    'sharp': 'cactus,thorn,needle,hedgehog,knife,shard,spike,nail,rose,pin,sword,fork'.split(','),
    'hot': 'fire,candle,lamp,stove,torch,lava,campfire,kettle,ember,lantern'.split(','),
    'cold': 'ice,snowball,icicle,stone,marble,snowman,pond,puddle'.split(','),
    'soft': 'pillow,blanket,feather,moss,teddy,cushion,kitten,bunny,ball,scarf,mushroom,flower'.split(','),
    'wet': 'pond,puddle,fish,frog,sponge,fountain,snail'.split(','),
    'sticky': 'honey,slime,glue,mud,resin,jam'.split(','),
    'sweet': 'apple,berry,cake,cookie,strawberry,cherry,pear,melon,candy,banana,pancake,peach'.split(','),
    'sour': 'lemon,lime,gooseberry,pickle,grapefruit'.split(','),
    'bitter': 'acorn,root,olive,leaf,coffee bean'.split(','),
    'salty': 'pretzel,cracker,chip,cheese,bread,peanut'.split(','),
    '': 'box,chair,table,house,bell,drum,kite,star,moon,tree,flower,stone,bush,book,cup,door,ladder,hat,boat,wheel,robot,ghost,bird,cat,dog,tower,bridge,lamp,mirror,clock'.split(','),
}
WORLD = ('ocean,sea,mountain,desert,forest,volcano,dragon,unicorn,elephant,horse,cow,lion,penguin,spider,bee,whale,monkey,mouse,butterfly,train,car,bus,plane,bicycle,ship,rocket,'
         'phone,computer,camera,guitar,piano,violin,trumpet,pizza,soup,noodle,sandwich,sausage,potato,carrot,tomato,onion,castle,church,school,hospital,shop,market,street,city,'
         'village,river,lake,rainbow,storm,planet,comet,wizard,witch,king,queen,knight,pirate,doctor,teacher,farmer,clown,giant,fairy,zebra,giraffe,camel,goat,sheep,pig,chicken,duck,'
         'goose,owl,wolf,bear,fox,squirrel,rabbit,turtle,crocodile,snake,lizard,window,chimney,garden,umbrella,glove,sock,shirt,ring,crown,coin,hammer,rope,bucket,broom,spoon,plate,'
         'letter,newspaper,painting,statue,balloon,puzzle,doll,trumpet,whistle,magnet,battery,engine,tractor,truck,helicopter,submarine,tunnel,island,cave,waterfall,iceberg').split(',')
PLACES = ('France,Germany,Italy,Spain,Japan,China,India,Brazil,Canada,Russia,Egypt,Greece,Sweden,Norway,Poland,Turkey,Mexico,Peru,Kenya,Paris,London,Berlin,Rome,Tokyo,New York,Vienna,Munich,'
          'Africa,Europe,Asia,America,Australia,Mars,Hamburg,Madrid,Moscow,Sydney,Chicago,Texas,California,Portugal,Austria,Iceland,Ireland,Scotland').split(',')
PERSONS = ('Anna,Ben,Clara,David,Emma,Finn,Greta,Hannah,Ida,Jonas,Karl,Lena,Max,Nina,Oscar,Paul,Rosa,Sarah,Tim,Vera,Albert Einstein,Napoleon,Mozart,Shakespeare,Cleopatra,Santa,'
           'Batman,Tom,Lisa,Peter,Maria,Julia,Simon,Felix,Laura,Leo,Mia,Noah,Sofia,Alex,Chris,Sam').split(',')
YOUR_NAMES = ('emanuel,anna,ben,clara,david,emma,finn,greta,hannah,ida,jonas,karl,lena,max,nina,oscar,paul,rosa,sarah,tim,vera,tom,lisa,peter,maria,julia,simon,felix,laura,leo,mia,noah,sofia,'
              'alex,chris,sam,robin,kim,lukas,moritz,elias,marie,theo,ella,jan,eva,marco,ryan,kate,jack,lucy,adam,ruby,dylan').split(',')
HER_NAMES = 'luna,mira,yuki,lily,aria,nora,ivy,willow,fern,wren,hazel,iris,juno,lumi,elin,sora,mae,opal,robin,skye,daisy,pearl,cleo,faye,nova,qualia,tilda,ayla,kiri,noa'.split(',')
YOU_FACTS = ['am tired today', 'like rain', 'have a dog', 'love music', 'am sad', 'want to be a painter', 'have a sister', 'like the sea', 'am happy', 'live far away', 'like the color blue', 'can swim',
             'have a cat', 'love cake', 'work a lot', 'need a break', 'made you a house', 'like old stones', 'can not sleep', 'have two brothers']
HER_FACTS = ['are brave', 'are my friend', 'are funny', 'look pretty', 'can dance', 'are very small', 'have long hair', 'are clever', 'are kind', 'look like a cloud', 'are silly']
TOLD = [('is hot', 'hot'), ('is cold', 'cold'), ('is soft', 'soft'), ('is sharp', 'sharp'), ('is sweet', 'sweet'), ('is sour', 'sour'), ('hurts', None), ('can fly', None), ('can swim', None), ('is big', None),
        ('is very old', None), ('lives in the water', None), ('sleeps all day', None), ('grows in the dark', None), ('is green', None), ('can glow', None), ('makes music', None), ('is made of glass', None),
        ('has four legs', None), ('is loud', None), ('smells nice', None), ('likes the rain', None), ('can be eaten', None), ('is heavy', None), ('tastes strange', None), ('never sleeps', None), ('is round', None),
        ('is afraid of water', None), ('has a long nose', None), ('can sing', None), ('moves at night', None), ('is dangerous', None)]
GENERAL_CHAT = [('Hello!', 'happy', 'Hello, you.'), ('ok', 'none', 'Mh.'), ('What are you doing?', 'grin', 'Nothing, very carefully.'),
                ('Nice weather.', 'happy', 'The light thinks so too.'), ('I am back', 'happy', 'There you are!'), ('You are silly', 'grin', 'Thank you, I practise.'), ('Thanks', 'happy', 'Any time.'),
                ('Do you like the sky?', 'love', 'I never get tired of it.'), ('haha', 'laugh', 'I like that sound.'), ('What do you see?', 'happy', 'Sky, mostly.')]

START = 'b bl br c cl cr d dr f fl fr g gl gr h j k kl l m n p pl pr qu r s sh sk sl sn sp squ st t tr v w wh y z'.split()
MIDDLE = 'a e i o u oo ee a i o u e'.split()
END = 'b ck d ff g l ll m mm n nk p pp r sk ss t tt x zz ng sh'.split()
TAIL = ['', '', 'a', 'o', 'le', 'el', 'er', 'y', 'u', 'in', 'ish', 'et', 'ka', 'mo', 'lo', 'by', 'rel', 'sa']
COMPOUND = 'berry stone flower leaf bulb bean fruit tail puff ball wing root shell cup star moss'.split()


def invented(rnd: random.Random, test: bool) -> str:
    """A word that does not exist; a tenth of all of them is kept for testing."""
    while True:
        w = rnd.choice(START) + rnd.choice(MIDDLE) + rnd.choice(END)
        tail = rnd.choice(TAIL)
        w += tail
        if rnd.random() < 0.2:
            w += rnd.choice(COMPOUND)
        if not 4 <= len(w) <= 12:
            continue
        if (sum(ord(c) * (i + 3) for i, c in enumerate(w)) % 10 == 0) == test:
            return w


def tokens(text: str) -> int:
    """memory/retrieval.ts"""
    return -(-max(len(text) / 4, len(text.split()) * 1.25) // 1)


def plural(w: str) -> str:
    if re.search(r'[^aeiou]y$', w):
        return w[:-1] + 'ies'
    return w + ('es' if re.search(r'(s|x|z|ch|sh)$', w) else 's')


# ------------------------------------------------------------------ things
@dataclass
class Thing:
    word: str | None
    look: str
    name: str = ''
    sensed: list[str] = field(default_factory=list)  # what she has felt
    touched: bool = False
    eaten: bool = False
    food: bool = False
    heard: bool = False
    unknown: bool = False
    away: bool = False
    told: str | None = None
    wrong: str | None = None

    @property
    def label(self) -> str:
        return self.word or self.look

    @property
    def hurts(self) -> bool:
        return bool({'sharp', 'hot'} & set(self.sensed))

    @property
    def adjectives(self) -> list[str]:
        return [s for s in self.sensed if s != 'smells nice']

    @property
    def main(self) -> str:
        """The most telling sensation."""
        for s in ('sharp', 'hot'):
            if s in self.sensed:
                return s
        return (self.adjectives or ['strange'])[0]

    def told_part(self) -> str:
        parts = []
        if self.told:
            parts.append(f'you said it {self.told}')
        if self.wrong:
            parts.append(f'you said it {self.wrong}, but i found out it is not so')
        return '. '.join(parts)

    def line(self) -> str:
        if self.heard:
            return f'{self.word}: i never saw it. {self.told_part()}.'
        if not self.touched and not self.eaten:
            own = f'{self.label}: i only saw it'
        else:
            parts = [f'{self.label}: {", ".join(self.sensed) or "nothing special"}']
            if self.hurts:
                parts.append('it hurt me')
            if self.eaten:
                parts.append('i can eat it' if self.food else 'it is no food')
            own = '. '.join(parts)
        return '. '.join(x for x in (own, self.told_part()) if x) + '.'

    def episode(self, rnd: random.Random) -> str:
        when = rnd.choice(['just now', 'today', 'yesterday', 'some days ago'])
        what = f'the {self.word}' if self.word else self.look
        deed = 'ate' if self.eaten and rnd.random() < 0.6 else 'touched'
        felt = [s for s in self.sensed if deed == 'ate' or s in TOUCH]
        parts = [f'i {deed} {what}', f'it was {" and ".join(felt)}' if felt else '', 'it hurt' if self.hurts else '']
        return f'{when}, ' + '. '.join(p for p in parts if p) + '.'


def listed(words: list[str], smells: bool) -> str:
    text = words[0] if len(words) == 1 else ', '.join(words[:-1]) + ' and ' + words[-1]
    return text + (', and it smells nice' if smells else '')


# ------------------------------------------------------------------ scenes
@dataclass
class Scene:
    head: dict[str, str]
    turns: list[dict]  # {'you': [...], 'her': [(emotions, text)], 'do': [...]}
    source: str


def read_scenes() -> list[Scene]:
    scenes: list[Scene] = []
    for path in sorted((ROOT / 'dialogues').glob('scenes_*.txt')):
        for n, raw in enumerate(path.read_text('utf8').splitlines(), 1):
            line = raw.strip()
            if not line:
                continue
            if line.startswith('#'):
                head = {}
                for part in line[1:].split('|'):
                    key, _, value = part.strip().partition(':')
                    if key:
                        head[key.strip()] = value.strip()
                scenes.append(Scene(head, [{'you': [], 'her': [], 'do': []}], f'{path.name}:{n}'))
                continue
            turn = scenes[-1].turns[-1]
            if turn['her'] and not line.startswith('H'):
                turn = {'you': [], 'her': [], 'do': []}
                scenes[-1].turns.append(turn)
            if line.startswith('>'):
                turn['do'].append(line[1:].strip())
            elif line.startswith('Y:'):
                turn['you'].append(line[2:].strip())
            else:
                m = re.match(r'H <([a-z/]+)>: (.+)$', line)
                assert m, f'{path.name}:{n}: {line}'
                turn['her'].append((m.group(1).split('/'), m.group(2)))
    for s in scenes:
        for t in s.turns:
            assert t['you'] and t['her'], s.source
    return scenes


class Maker:
    def __init__(self, rnd: random.Random, test: bool):
        self.rnd = rnd
        self.test = test
        self.used: set[str] = set()

    # ---- making things
    def word(self, sensed: list[str], unknown: bool = False) -> str:
        rnd = self.rnd
        for _ in range(50):
            if self.test or rnd.random() < 0.5:
                w = invented(rnd, self.test)
            elif unknown:
                w = rnd.choice(WORLD)
            else:
                fitting = [x for s in sensed for x in REAL.get(s, [])]
                # sometimes a word that does not fit: what counts is what she lived through
                w = rnd.choice(fitting) if fitting and rnd.random() < 0.6 else rnd.choice(rnd.choice(list(REAL.values())))
            if w not in self.used:
                break
        self.used.add(w)
        return w

    def look(self) -> str:
        for _ in range(50):
            look = f'something {self.rnd.choice(SIZES)}{self.rnd.choice(COLORS)}'
            if look not in self.used:
                break
        self.used.add(look)
        return look

    def thing(self, spec: str) -> Thing:
        rnd = self.rnd
        quoted = re.findall(r'(told|wrong) "([^"]+)"', spec)
        flags = re.sub(r'(told|wrong) "[^"]+"', lambda m: m.group(1), spec).split()
        given = [s for s in SENSATIONS if s in flags]
        sensed = list(given)
        if 'hurt' in flags and not {'sharp', 'hot'} & set(sensed):
            sensed.append(rnd.choice(['sharp', 'hot']))
        touched = any(f in flags for f in ('touched', '?', 'hurt', 'food', 'nofood', 'noeat')) or bool(sensed)
        eaten = 'food' in flags or 'nofood' in flags or any(s in TASTE for s in sensed)
        if '?' in flags:
            sensed += rnd.sample(['soft', 'cold', 'sticky', 'wet', 'soft', 'cold'], rnd.choice([1, 1, 2]))
        if 'food' in flags and not any(s in TASTE for s in sensed):
            sensed.append(rnd.choice(['sweet', 'salty']))
        if touched and rnd.random() < 0.15 and 'hurt' not in flags:
            sensed.append('smells nice')
        if eaten and rnd.random() < 0.3 and not {'soft', 'hot', 'sharp', 'cold'} & set(sensed):
            sensed.append('soft')
        sensed = [s for s in SENSATIONS if s in sensed]
        away = 'away' in flags
        t = Thing(None, self.look(), sensed=sensed, touched=touched, eaten=eaten, food='food' in flags or ('sweet' in given and 'nofood' not in flags),
                  heard='heard' in flags, unknown='unknown' in flags, away=away)
        t.name = self.word(sensed, t.unknown or t.heard)
        if 'unnamed' not in flags:
            t.word = t.name
        for kind, text in quoted:
            setattr(t, kind, text)
        if 'told' in flags and not t.told:
            told = [x for x, s in TOLD if s is None or s not in sensed]
            t.told = rnd.choice(told)
        if t.heard and not t.told:
            t.told = rnd.choice(TOLD)[0]
        return t

    def other(self, avoid: set[str]) -> Thing:
        """Something that has nothing to do with it."""
        rnd = self.rnd
        for _ in range(40):
            spec = rnd.choice(['seen', 'seen', '? touched', '? touched', '? touched noeat', 'hurt', 'food', 'sweet food', 'sour food', 'nofood touched', '? nofood', 'heard told', 'touched', 'soft touched', 'bitter', '? told', 'seen told'])
            if rnd.random() < 0.15 and 'heard' not in spec:
                spec += ' unnamed'
            t = self.thing(spec)
            if 'hurt' in avoid and t.hurts or 'food' in avoid and t.food or avoid & set(t.sensed):
                continue
            return t
        return self.thing('seen')


LEVELS = {'high': 0.8, 'medium': 0.45}


def state_line(rnd: random.Random, spec: str, time: str, strong: bool) -> str:
    """report.ts stateLine: only what is worth mentioning."""
    s: dict[str, str] = {}
    for key, p in (('curious', 0.6), ('hungry', 0.45), ('tired', 0.5 if time == 'night' else 0.25)):
        if rnd.random() < p:
            s[key] = rnd.choice(['medium', 'medium', 'high']) if not strong else 'medium'
    if rnd.random() < 0.15:
        s['happy'] = rnd.choice(['medium', 'high', 'high'])
    for key in ('fear', 'pain', 'wet', 'cold', 'sticky'):
        if rnd.random() < 0.03:
            s[key] = 'medium'
    for part in filter(None, (x.strip() for x in spec.split(','))):
        words = part.split()
        if words[0] in ('not', 'no'):
            s.pop(words[1], None)
            if words[1] == 'tired':
                s.pop('tired', None)
        else:
            s[words[0]] = words[1]
    parts = [f'{k}: {s[k]}' for k in BODY if k in s and s[k] != 'low']
    if s.get('happy') == 'low':
        parts.append('happy: low')
    return ', '.join([*parts, f'time: {time}'])


def event_text(verb: str, t: Thing | None) -> str:
    it = t.label if t else 'something'
    return {
        'show': f'you show: {it}', 'removed': f'you took away: {it}', 'touched': f'i touched {it}', 'ate': f'i ate {it}', 'hurt': f'{it} hurt me',
        'asked': f'i asked you about {it}', 'learned': f'you told me the word: {it}', 'dressed': 'you put something on my head', 'back': 'you came back',
    }[verb]


def typed(text: str, rnd: random.Random) -> str:
    """People type without caring much."""
    if rnd.random() < 0.45:
        text = text.lower()
    if rnd.random() < 0.3:
        text = text.rstrip('.!')
    if rnd.random() < 0.1:
        text = text.replace("'", '')
    if rnd.random() < 0.08:
        text = text.rstrip('?')
    if rnd.random() < 0.03 and len(text) > 6:
        i = rnd.randrange(1, len(text) - 2)
        text = text[:i] + text[i + 1] + text[i] + text[i + 2:]
    return text


def fill(text: str, values: dict[str, str], rnd: random.Random, lower: bool = False) -> str:
    text = re.sub(r'\[([^\]]*\|[^\]]*)\]', lambda m: rnd.choice(m.group(1).split('|')), text)

    def put(m: re.Match) -> str:
        key = m.group(1)
        if key in values:
            return values[key]
        low = key[0].lower() + key[1:]
        v = values[low]
        return v[:1].upper() + v[1:]

    text = re.sub(r'\{([A-Za-z.]+)\}', put, text)
    text = re.sub(r'\b([Aa]) (?=[aeiou])', r'\1n ', text)
    # a sentence starts with a capital
    return text if lower else re.sub(r'(^|[.!?] )([a-z])', lambda m: m.group(1) + m.group(2).upper(), text)


def instances(scene: Scene, rnd: random.Random, test: bool) -> list[dict]:
    """One run through a scene: one example per turn."""
    h = scene.head
    mk = Maker(rnd, test)
    things = {k: mk.thing(h[k]) for k in 'ab' if k in h}
    avoid = set(h.get('avoid', '').split())
    time = h.get('time', '') or rnd.choice(TIMES)
    you_name = rnd.choice(YOUR_NAMES) if not test else invented(rnd, True)
    her_name = rnd.choice(HER_NAMES) if not test else invented(rnd, True)

    # ---- what else she knows
    others = [] if 'none' in h else [mk.other(avoid) for _ in range(rnd.choice([0, 0, 1, 2, 2, 3, 4, 5]))]
    if 'a' in h and not things['a'].hurts and 'hurt' not in avoid and rnd.random() < 0.1:
        others.append(mk.thing('hurt'))
    lines: list[tuple[float, object]] = []
    for t in things.values():
        if not t.unknown:
            lines.append((5.5 + rnd.random(), t))
    knows_you = 'named' in h.get('you', '').split() or ('you' not in h and rnd.random() < 0.35)
    knows_me = 'named' in h.get('me', '').split() or ('me' not in h and rnd.random() < 0.25)
    if knows_you:
        lines.append((3 + (2 if 'you' in h else 0) + rnd.random(), f'your name is {you_name}.'))
    if knows_me:
        lines.append((3 + (2 if 'me' in h else 0) + rnd.random(), f'my name is {her_name}.'))
    for key, who, pool in (('youfact', 'i', YOU_FACTS), ('herfact', 'you', HER_FACTS)):
        if h.get(key, '').startswith('"'):
            lines.append((5 + rnd.random(), f'you said: {who} {h[key].strip(chr(34))}.'))
        elif key not in h and 'youfact' not in h and rnd.random() < 0.2:
            lines.append((1 + 2 * rnd.random(), f'you said: {who} {rnd.choice(pool)}.'))
    for t in others:
        lines.append((1 + 2 * rnd.random(), t))
    everything = [*things.values(), *others]
    rules = {h['rule']} if 'rule' in h else set()
    for s in ('sharp', 'hot'):
        if any(s in t.sensed for t in everything) and s not in avoid and rnd.random() < 0.35:
            rules.add(s)
    for s in rules:
        lines.append((4 if h.get('rule') == s else 1.5 + 2 * rnd.random(), f'{s} things hurt.'))
    if not avoid and rnd.random() < 0.06:
        s = rnd.choice(['sharp', 'hot', 'cold', 'sticky'])
        if s not in rules:
            lines.append((1.5, f'you said: {s} things hurt.'))
    if any(t.eaten and 'sweet' in t.sensed and t.food for t in everything) and not avoid and rnd.random() < 0.2:
        lines.append((1.5, 'sweet things are food.'))
    episodes = [t for t in everything if (t.hurts or t.food) and (t.touched or t.eaten) and not t.heard]
    for t in rnd.sample(episodes, min(len(episodes), rnd.choice([0, 0, 1, 2]))):
        lines.append((1 + 2 * rnd.random(), ('episode', t)))
    if rnd.random() < 0.03:
        lines.append((1.2, f'{rnd.choice(["today", "yesterday"])}, i wore something.'))
    lines.sort(key=lambda x: -x[0])
    episode_seed = rnd.random()

    def memory() -> str:
        out, used = [], 0
        for _, x in lines:
            if isinstance(x, Thing):
                text = x.line()
            elif isinstance(x, tuple):
                text = x[1].episode(random.Random(episode_seed))
            else:
                text = x
            n = tokens(text)
            if used + n > 150 or text in out:
                continue
            out.append(text)
            used += n
        return ' '.join(out) or 'nothing yet.'

    # ---- what is around her
    in_sight = [t for t in things.values() if not (t.away or t.heard or t.unknown)]
    around = in_sight + [t for t in others if not t.heard and rnd.random() < 0.45]
    nature = rnd.sample(NATURE, rnd.choice([0, 1, 2, 3]))
    rnd.shuffle(around)

    def sees() -> str:
        labels = [t.label for t in around] + nature
        return ', '.join(dict.fromkeys(labels[:6])) or 'nothing'

    # ---- what just happened
    news: list[tuple[str, Thing | None]] = []
    spec = h.get('event', '')
    if not spec and rnd.random() < 0.3 and others:
        o = [t for t in others if not t.heard]
        for t in rnd.sample(o, min(len(o), rnd.choice([1, 1, 2]))):
            verbs = ['show', 'removed'] if not t.touched else ['show', 'touched', 'removed'] if not t.eaten else ['ate', 'show']
            if t.hurts:
                verbs = ['show']
            news.append((rnd.choice(verbs), t))
            if news[-1][0] == 'removed' and t in around:
                around.remove(t)
    if not spec and rnd.random() < 0.06:
        news.append(('back', None))
    if spec and spec != 'none':
        verb, _, who = spec.partition(' ')
        news.append((verb, things.get(who)))
        if verb == 'removed' and things.get(who) in around:
            around.remove(things[who])

    strong = scene.source.startswith('scenes_01') and 'state' not in h
    spec_state = h.get('state', '')
    if strong:
        spec_state += ', not pain, not fear, not wet, not cold, not sticky'
    state = state_line(rnd, spec_state, time, strong)

    values: dict[str, str] = {'you': you_name.capitalize(), 'me': her_name.capitalize(), 'place': rnd.choice(PLACES), 'person': rnd.choice(PERSONS)}
    if test:
        values['place'] = invented(rnd, True).capitalize()
        values['person'] = invented(rnd, True).capitalize()
    for k, t in things.items():
        taste = [s for s in t.sensed if s in TASTE]
        values |= {k: t.name, f'{k}s': plural(t.name), f'{k}.s': t.main, f'{k}.look': t.look.removeprefix('something '), f'{k}.color': t.look.split()[-1], f'{k}.told': t.told or '',
                   f'{k}.taste': (taste or ['strange'])[0], f'{k}.list': listed(t.adjectives or ['quiet'], 'smells nice' in t.sensed)}

    # ---- earlier talk
    history: list[str] = []
    if rnd.random() < 0.3:
        for y, e, x in rnd.sample(GENERAL_CHAT, rnd.choice([1, 1, 2])):
            history += [f'[you] {typed(y, rnd)}', f'[her]<{e}> {x}<end>']

    out = []
    for turn in scene.turns:
        for do in turn['do']:
            verb, _, who = do.partition(' ')
            if verb == 'name':
                t = things[who]
                t.word = t.name
                news = [(v, x) for v, x in news if not (v == 'asked' and x is t)] + [('learned', t)]
        you = typed(fill(rnd.choice(turn['you']), values, rnd, lower=True), rnd)
        emotions, her = rnd.choice(turn['her'])
        her = fill(her, values, rnd)
        emotion = rnd.choice(emotions)
        while sum(map(tokens, history)) > 130:
            history = history[1:]
        prompt = '\n'.join([
            f'[memory] {memory()}',
            *history,
            *([f'[event] {". ".join(event_text(v, t) for v, t in news[-3:])}'] if news else []),
            f'[state] {state}, sees: {sees()}',
            f'[you] {you}',
            '[her]',
        ])
        out.append({'prompt': prompt, 'reply': f'<{emotion}> {her}<end>', 'scene': scene.source,
                    'check': {k: {'name': t.name, 'sensed': t.adjectives, 'known': not t.unknown} for k, t in things.items()}})
        history += [f'[you] {you}', f'[her]<{emotion}> {her}<end>']
    return out


# ------------------------------------------------------------------ the first dialogues
def written(rnd: random.Random) -> list[dict]:
    """voice_01.jsonl, in today's prompt format."""
    out = []
    for line in (ROOT / 'dialogues' / 'voice_01.jsonl').read_text('utf8').splitlines():
        d = json.loads(line)
        look = f'something {rnd.choice(SIZES)}{rnd.choice(COLORS)}'
        new = lambda s: re.sub(r'\bsomething\b', look, re.sub(r'\b\w+ hurt me', 'it hurt me', re.sub(r'\b\w+ is no food', 'it is no food', re.sub(r'i can eat \w+', 'i can eat it', re.sub(r' i (love|like|do not like) it\.', '', s)))))
        memory = new(d['memory']) or 'nothing yet.'
        event = d['event'] if 'hurt me' in d['event'] else new(d['event'])
        history: list[str] = []
        sees = [m for m in re.findall(r'(?:^|\. )([a-z ]+): ', memory)][:3] + rnd.sample(NATURE, rnd.choice([0, 1, 2]))
        for t in d['turns']:
            you = typed(t['you'], rnd)
            reply = f"<{t['emotion']}> {t['her']}<end>"
            prompt = '\n'.join([f'[memory] {memory}', *history, *([f'[event] {event}'] if event else []),
                                f"[state] {d['state']}, sees: {', '.join(dict.fromkeys(sees)) or 'nothing'}", f'[you] {you}', '[her]'])
            out.append({'prompt': prompt, 'reply': reply, 'scene': 'voice_01', 'check': {}})
            history += [f'[you] {you}', f'[her]{reply}']
    return out


def main() -> None:
    total = int(sys.argv[1]) if len(sys.argv) > 1 else 24000
    scenes = read_scenes()
    # a scene counts by how much is in it; with things in it, more (they vary)
    weight = [sum(len(t['her']) for t in s.turns) ** 0.7 * (1.8 if 'a' in s.head else 1) for s in scenes]
    rnd = random.Random(11)
    train: list[dict] = []
    for s in scenes:
        train += instances(s, rnd, False)
    while len(train) < total:
        train += instances(rnd.choices(scenes, weight)[0], rnd, False)
    for _ in range(15):
        train += written(rnd)
    rnd.shuffle(train)
    rnd = random.Random(12)
    test: list[dict] = []
    for s in rnd.sample(scenes, len(scenes)):
        if 'a' in s.head or rnd.random() < 0.3:
            test += instances(s, rnd, True)
    OUT.mkdir(exist_ok=True)
    for name, rows in (('voice_train', train), ('voice_test', test)):
        with (OUT / f'{name}.jsonl').open('w', encoding='utf8', newline='\n') as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
    replies = {t for s in scenes for turn in s.turns for _, t in turn['her']}
    print(f'{len(scenes)} scenes, {len(replies)} written replies, {len(train)} examples ({len({r["prompt"] + r["reply"] for r in train})} different), {len(test)} test')


if __name__ == '__main__':
    main()
