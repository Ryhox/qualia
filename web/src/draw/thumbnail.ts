import { BOIL_FRAMES, boundsOf, drawStrokes, type Stroke } from './strokes';

/** Pixels of one frame. */
const THUMB = 112;

/** A small picture of a drawing: all boil frames side by side in one canvas; CSS steps through them. */
export function thumbnail(strokes: Stroke[]): HTMLElement {
  const view = document.createElement('span');
  view.className = 'qb-view';
  const c = document.createElement('canvas');
  c.width = THUMB * BOIL_FRAMES;
  c.height = THUMB;
  view.append(c);
  const ctx = c.getContext('2d')!;
  const box = boundsOf(strokes);
  if (!box) return view;
  const side = Math.max(box.w, box.h);
  const k = (THUMB - 8) / side;
  const frame = document.createElement('canvas');
  frame.width = frame.height = THUMB;
  const fc = frame.getContext('2d')!;
  // thin lines would vanish when a big drawing gets this small
  const visible = strokes.map((s) => (s.tool === 'line' ? { ...s, width: Math.max(s.width, 3.2 / k) } : s));
  for (let f = 0; f < BOIL_FRAMES; f++) {
    fc.setTransform(1, 0, 0, 1, 0, 0);
    fc.clearRect(0, 0, THUMB, THUMB);
    fc.setTransform(k, 0, 0, k, THUMB / 2 - (box.x + box.w / 2) * k, THUMB / 2 - (box.y + box.h / 2) * k);
    drawStrokes(fc, visible, f);
    ctx.drawImage(frame, f * THUMB, 0);
  }
  return view;
}
