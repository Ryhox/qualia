import GUI from 'lil-gui';
import { G } from '../render/globals';
import type { DayCycle } from '../world/dayCycle';
import type { Post } from '../render/post';

/** Debug panel (lil-gui), hidden until F2 or ` is pressed. */
export function createDebugPanel(day: DayCycle, post: Post): GUI {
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
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F2' || e.key === '`') {
      e.preventDefault();
      if (gui._hidden) gui.show();
      else gui.hide();
    }
  });
  window.setInterval(() => {
    if (!gui._hidden) hourCtl.setValue(day.time * 24).updateDisplay();
  }, 500);
  return gui;
}
