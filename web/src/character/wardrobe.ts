import { Mesh, Object3D, SkinnedMesh } from 'three';
import { createWearable, type Wearable } from '../draw/wearable';
import { boundsOf, type Stroke } from '../draw/strokes';
import { FrontView } from './frontView';
import { HeadPreview } from './headPreview';

/** On the face (glasses, a moustache): lies in front of it. Hat: to be seen from all sides. */
export type WearPlace = 'face' | 'hat';

export interface WearDrawing {
  name: string;
  strokes: Stroke[];
  place: WearPlace;
  /** Name of the ready-made thing this is, if it is one. */
  ready?: string;
}

export interface Worn extends WearDrawing {
  id: number;
}

const STORE_KEY = 'qualia.wardrobe';

/** The part of her (model units, bind pose) the drawing sheet shows: a square round her head. */
export const WEAR_VIEW = { size: 1.6, left: -0.8, top: 3.25 };

/** Drawn things she wears on her head. They follow the head bone; kept in the browser. */
export class Wardrobe {
  private mount = new Object3D();
  private worn: Array<{ item: Worn; wearable: Wearable }> = [];
  private nextId = 1;
  private front: FrontView;
  /** Her head in 3D, as a template to draw on. */
  readonly preview: HeadPreview;

  constructor(meshes: Mesh[], head: Object3D) {
    const skinned = meshes.find((m) => (m as SkinnedMesh).isSkinnedMesh) as SkinnedMesh;
    const { bones, boneInverses } = skinned.skeleton;
    // children of the mount are placed in the bind pose of the model
    this.mount.matrix.copy(boneInverses[bones.findIndex((b) => b === head)]);
    this.mount.matrixAutoUpdate = false;
    head.add(this.mount);
    this.front = new FrontView(meshes);
    this.preview = new HeadPreview(meshes, head, WEAR_VIEW);
    this.restore();
  }

  get items(): Worn[] {
    return this.worn.map((w) => w.item);
  }

  put(drawing: WearDrawing): boolean {
    if (!this.attach({ ...drawing, id: this.nextId })) return false;
    this.save();
    return true;
  }

  takeOff(id: number): void {
    const i = this.worn.findIndex((w) => w.item.id === id);
    if (i < 0) return;
    const [w] = this.worn.splice(i, 1);
    this.mount.remove(w.wearable.mesh);
    w.wearable.dispose();
    this.save();
  }

  private attach(item: Worn): boolean {
    const box = boundsOf(item.strokes);
    if (!box) return false;
    const layer = this.worn.length * 0.008;
    const wearable = createWearable(item.strokes, box, item.place, WEAR_VIEW, (x, y) => this.front.surface(x, y) + 0.015 + layer);
    this.mount.add(wearable.mesh);
    this.worn.push({ item, wearable });
    this.nextId = Math.max(this.nextId, item.id + 1);
    return true;
  }

  private restore(): void {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as unknown;
      if (!Array.isArray(saved)) return;
      for (const w of saved as Worn[]) {
        if (Array.isArray(w?.strokes)) this.attach(w);
      }
    } catch {
      // no storage, or unreadable: she wears nothing extra
    }
  }

  private save(): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.items));
    } catch (err) {
      console.warn('could not save what she wears', err);
    }
  }
}
