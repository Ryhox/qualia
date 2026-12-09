import GUI from 'lil-gui';
import { G } from '../render/globals';
import type { DayCycle } from '../world/dayCycle';
import type { Post } from '../render/post';
import type { Girl } from '../character/girl';
import { EMOTIONS } from '../character/emotions';
import { worldState } from '../engine/worldState';
import { BODY_KEYS } from '../engine/body';
import type { Mind } from '../mind/mind';
import { download, restore } from '../memory/backup';
import type { Memory } from '../memory/memory';
import { describeMemory, describeThoughts } from './mindView';

function pickBackup(mind: Mind, memory: Memory): void {
  const pick = document.createElement('input');
  pick.type = 'file';
  pick.accept = '.json,application/json';
  pick.addEventListener('change', () => {
    const file = pick.files?.[0];
    if (!file) return;
    file
      .text()
      .then((text) => restore(text, mind, memory))
      .then(() => location.reload())
      .catch((err: unknown) => console.warn('could not load the backup', err));
  });
  pick.click();
}

/** Debug panel (lil-gui), hidden until F2 or ` is pressed. */
export function createDebugPanel(day: DayCycle, post: Post, girl: Girl, mind: Mind, memory: Memory): GUI {
  const gui = new GUI({ title: 'qualia debug' });
  gui.hide();
  const state = {
    hour: day.time * 24,
    dayMinutes: day.dayLength / 60,
    get paused() {
      return day.paused;
    },
    set paused(v: boolean) {
      day.paused = v;
    },
  };
  const f = gui.addFolder('time');
  const hourCtl = f.add(state, 'hour', 0, 24, 0.01).name('time of day').onChange((v: number) => day.set(v / 24));
  f.add(state, 'dayMinutes', 0.5, 60, 0.5).name('day length (min)').onChange((v: number) => (day.dayLength = v * 60));
  f.add(state, 'paused');
  const w = gui.addFolder('look');
  w.add(G.uWind, 'value', 0, 3, 0.01).name('wind');
  w.add(post.settings, 'ink', 0, 1, 0.01).name('ink lines');
  w.add(post.settings, 'inkWidth', 0.5, 2.5, 0.05).name('ink width');
  w.add(post.settings, 'grain', 0, 0.12, 0.005).name('paper grain');
  w.add(post.settings, 'fogTop', -20, 5, 0.5).name('fog top');
  w.add(post.settings, 'fogBottom', -150, -10, 1).name('fog bottom');
  w.add(post.settings, 'rays', 0, 1.5, 0.01).name('sun rays');
  w.add(post.settings, 'vignette', 0, 0.6, 0.01).name('vignette');
  const h = gui.addFolder('her');
  const b = girl.behavior;
  const actions = {
    'sit down': () => b.rest('sit'),
    'lie down': () => b.rest('sleep'),
    touch: () => b.act('touch'),
    ouch: () => b.act('ouch'),
    'happy hop': () => b.act('happy'),
    'carry on': () => b.carryOn(),
  };
  for (const name of Object.keys(actions) as Array<keyof typeof actions>) h.add(actions, name);
  h.add({ clip: girl.anim.names[0] }, 'clip', girl.anim.names).name('play clip').onChange((n: string) => b.demo(n));
  const body = gui.addFolder('body');
  // updated with the rest below, only while the panel is open (lil-gui's listen() writes the page every frame)
  const bodyCtls = BODY_KEYS.map((k) => body.add(mind.body.state, k, 0, 1, 0.01));
  const m = gui.addFolder('mind');
  const notes = document.createElement('div');
  notes.className = 'qi-mind';
  m.$children.append(notes);
  m.add({ emotion: 'none' }, 'emotion', [...EMOTIONS]).onChange((emotion: string) => worldState.emit('emotion', { emotion }));
  const mem = gui.addFolder('memory');
  const known = document.createElement('div');
  known.className = 'qi-mind';
  mem.$children.append(known);
  mem.add({ save: () => download(mind, memory) }, 'save').name('save a backup');
  mem.add({ load: () => pickBackup(mind, memory) }, 'load').name('load a backup (replaces her)');
  // two clicks: there is no way back
  let sure = 0;
  const newborn = mem.add(
    {
      reset: () => {
        if (Date.now() - sure > 4000) {
          sure = Date.now();
          newborn.name('really forget everything? click again');
          window.setTimeout(() => newborn.name('newborn (forgets everything)'), 4000);
          return;
        }
        sure = 0;
        newborn.name('newborn (forgets everything)');
        mind.reset();
        memory.reset();
      },
    },
    'reset',
  );
  newborn.name('newborn (forgets everything)');
  for (const folder of [f, w, h]) folder.close();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F2' || e.key === '`') {
      e.preventDefault();
      if (gui._hidden) gui.show();
      else gui.hide();
    }
  });
  window.setInterval(() => {
    if (gui._hidden) return;
    hourCtl.setValue(day.time * 24).updateDisplay();
    for (const c of bodyCtls) c.updateDisplay();
    notes.textContent = describeThoughts(mind);
    if (!mem._closed) known.textContent = describeMemory(mind, memory, { inSight: b.inSight, focus: b.focus });
  }, 500);
  return gui;
}
