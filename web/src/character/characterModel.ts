import { AnimationClip, Bone, Box3, Color, DoubleSide, Group, Material, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MATERIALS } from '../render/palette';
import { createToonMaterial } from '../render/toonMaterial';

/** How tall she stands in the world (metres). */
const HEIGHT = 1.5;
/** Shadow sides drift toward this lavender instead of getting dark. */
const SHADE_TINT = new Color('#8f86ad');
/** Material slot of the eyes in qualia.glb (they get eyelids). */
const EYES = 'VillagerF.001';
/** Face, hands and shoes: coloured by the palette instead of the file. */
const SKIN = 'VillagerF';

/** Her model, scaled to the world and shaded like everything else in it. */
export interface CharacterModel {
  /** Holds the scaled model; feet at y = 0, facing +z. */
  root: Group;
  clips: AnimationClip[];
  meshes: Mesh[];
  head: Bone;
  scale: number;
  /** Drives the eyelids: 0 open, 1 closed. */
  blink: { value: number };
  /** Distance from the head bone to the top of the hair (model units). */
  headTop: number;
}

/** What a mesh looked like in the file. */
export interface MaterialSlot {
  name: string;
  color: Color;
}

type Uniforms = Record<string, { value: unknown }>;

function shadeOf(lit: Color): string {
  return `#${lit.clone().multiplyScalar(0.62).lerp(SHADE_TINT, 0.14).getHexString()}`;
}

/** Closing eyes: squash the eye shapes onto their middle (in the bind pose, before skinning). */
function eyeMaterial(lit: Color, mesh: Mesh, blink: { value: number }, uniforms: Uniforms): Material {
  const box = mesh.geometry.boundingBox!;
  return createToonMaterial({
    lit: `#${lit.getHexString()}`,
    shade: shadeOf(lit),
    side: DoubleSide,
    rim: 0,
    uniforms: { ...uniforms, uBlink: blink, uEyeY: { value: (box.min.y + box.max.y) / 2 } },
    vertexPars: 'uniform float uBlink;\nuniform float uEyeY;',
    vertexChunk: 'transformed.y = mix(transformed.y, uEyeY, uBlink * 0.88);',
  });
}

/** Her toon material for a slot. `uniforms` overrides shared ones (light tints, …). */
export function characterMaterial(slot: MaterialSlot, mesh: Mesh, blink: { value: number }, uniforms: Uniforms = {}): Material {
  if (slot.name === EYES) return eyeMaterial(slot.color, mesh, blink, uniforms);
  const colors = slot.name === SKIN ? MATERIALS.skin : { lit: `#${slot.color.getHexString()}`, shade: shadeOf(slot.color) };
  return createToonMaterial({ ...colors, side: DoubleSide, uniforms });
}

function findBone(root: Object3D, name: string): Bone {
  const b = root.getObjectByName(name) as Bone | undefined;
  if (!b?.isBone) throw new Error(`character: bone "${name}" not found`);
  return b;
}

export async function loadCharacter(base: string): Promise<CharacterModel> {
  const gltf = await new GLTFLoader().loadAsync(`${base}models/qualia.glb`);
  const scene = gltf.scene;
  const blink = { value: 0 };

  // the geometry is stored in the bind pose: measure her there
  scene.updateMatrixWorld(true);
  const box = new Box3();
  const meshes: Mesh[] = [];
  scene.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    meshes.push(m);
    m.geometry.computeBoundingBox();
    box.union(m.geometry.boundingBox!);
  });
  for (const m of meshes) {
    const src = m.material as MeshStandardMaterial;
    const slot: MaterialSlot = { name: src.name, color: src.color };
    m.userData.slot = slot;
    m.material = characterMaterial(slot, m, blink);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false; // the bind pose bounds do not follow the animation
  }

  const head = findBone(scene, 'DEF_head');
  const headTop = box.max.y - head.getWorldPosition(new Vector3()).y;
  const scale = HEIGHT / (box.max.y - box.min.y);
  scene.scale.setScalar(scale);
  const root = new Group();
  root.add(scene);
  return { root, clips: gltf.animations, meshes, head, scale, blink, headTop };
}
