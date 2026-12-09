import { parse, type Statement } from '../src/memory/parse';

const show = (s: Statement) => {
  const r = s.type === 'name' ? s.of : s.about;
  const who = r.kind === 'word' ? r.word : r.kind === 'all' ? `all:${r.sensation}` : r.kind;
  return s.type === 'name' ? `NAME ${who}=${s.names.join('+')}${s.explicit ? '!' : ''}` : `${who}|${s.text}${s.part ? `|${s.part}=${s.amount}` : ''}`;
};
const words = ['fire', 'cactus', 'apple', 'glimmer berry'];
const T: Array<[string, string, boolean?]> = [
  ['This is a plonk!', 'NAME this=plonk'],
  ["It's called a vessa.", 'NAME this=vessa!'],
  ["that's an apple", 'NAME this=apple'],
  ['this is a soft plonk', 'NAME this=plonk ; this|is soft|soft=1'],
  ['These are flowers.', 'NAME this=flower'],
  ['this is a stone and a tree and a flower', 'NAME this=stone+tree+flower'],
  ['a plonk', 'NAME this=plonk!', true],
  ['plonk', 'NAME this=plonk!', true],
  ['plonk', ''],
  ['yes', '', true],
  ['hello', '', true],
  ['I do not know', '', true],
  ['fire is hot', 'fire|is hot|hot=1'],
  ['Fire is hot and it hurts.', 'fire|is hot|hot=1 ; this|hurts|pain=1'],
  ["the cactus doesn't hurt", 'cactus|does not hurt|pain=0'],
  ['cactuses are spiky', 'cactus|is spiky|sharp=1'],
  ['Sharp things hurt.', 'all:sharp|hurts|pain=1'],
  ['the apple is sweet and soft', 'apple|is sweet|sweet=1 ; apple|is soft|soft=1'],
  ['you can eat apples', 'apple|can be eaten|food=1'],
  ["you can't eat it", 'this|can not be eaten|food=0'],
  ['My name is Emanuel.', 'NAME you=emanuel!'],
  ["I'm tired today", 'you|am tired today'],
  ['I call you Luna', 'NAME her=luna!'],
  ['you are brave', 'her|are brave'],
  ['What is that?', ''],
  ['is fire hot?', ''],
  ['do you like the apple', ''],
  ['Come here', ''],
  ['touch it', ''],
  ['dragons are big', 'dragon|is big'],
  ['its a thornbloom', 'NAME this=thornbloom'],
  ['its sweet, you can eat it', 'this|is sweet|sweet=1 ; this|can be eaten|food=1', true],
  ['careful its hot', 'this|is hot|hot=1'],
  ['grass?', 'NAME this=grass!', true],
  ['grass?', ''],
  ['maybe a plonka', 'NAME this=plonka!', true],
  ['i think its a zorble', 'NAME this=zorble!', true],
  ['you mean the bramble?', 'NAME this=bramble!', true],
  ['um a tree?', 'NAME this=tree!', true],
  ['what?', '', true],
  ['why?', '', true],
  ['no idea', '', true],
  ['is it hot?', '', true],
  ['you tell me', '', true],
  ['lol', '', true],
  ['guess', '', true],
  ['hmm idk', '', true],
  ['Hey, the glimmer berry can glow', 'glimmer berry|can glow'],
  ['it smells nice', 'this|smells nice|smells nice=1'],
  ["It isn't cold", 'this|is not cold|cold=0'],
  ['this is hot', 'this|is hot|hot=1'],
  ['Look, this is my friend', 'NAME this=friend'],
  ['there is nothing here', ''],
  ['I love you', 'you|love you'],
  ['good night', ''],
  ['good night', '', true],
  ['wow, nice', '', true],
];
let bad = 0;
for (const [text, want, asked] of T) {
  const got = parse(text, { words, asked: !!asked }).map(show).join(' ; ');
  if (got !== want) { bad++; console.log(`✗ ${text}${asked ? ' (asked)' : ''}\n   want ${want}\n   got  ${got}`); }
}
console.log(`${T.length - bad}/${T.length} ok`);
