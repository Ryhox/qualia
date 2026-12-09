import {
  BackSide,
  DoubleSide,
  FrontSide,
  MeshDepthMaterial,
  WebGLRenderTarget,
  type Camera,
  type Material,
  type Object3D,
  type Scene,
  type Side,
  type WebGLRenderer,
} from 'three';

const SHADOW_SIDE: Record<number, Side> = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide };

/** The material the shadow pass draws `m` with (as three.js's WebGLShadowMap picks it). */
function depthOf(object: Object3D & { customDepthMaterial?: Material }, m: Material): Material {
  if (object.customDepthMaterial) return object.customDepthMaterial;
  const src = m as Material & Partial<MeshDepthMaterial> & { shadowSide: Side | null };
  const d = new MeshDepthMaterial();
  d.side = src.shadowSide ?? SHADOW_SIDE[src.side];
  d.wireframe = src.wireframe ?? false;
  d.map = src.map ?? null;
  d.alphaMap = src.alphaMap ?? null;
  d.alphaTest = src.alphaToCoverage ? 0.5 : src.alphaTest;
  d.displacementMap = src.displacementMap ?? null;
  d.displacementScale = src.displacementScale ?? 1;
  d.clipShadows = src.clipShadows;
  d.clippingPlanes = src.clippingPlanes;
  return d;
}

/** Shows everything hidden under `root` until the returned function is called. */
function showAll(root: Object3D): () => void {
  const hidden: Object3D[] = [];
  root.traverse((o) => {
    if (!o.visible) {
      hidden.push(o);
      o.visible = true;
    }
  });
  return () => hidden.forEach((o) => (o.visible = false));
}

/**
 * Compiles every shader one frame needs, without drawing, and waits until the
 * browser has finished them on its own threads. Drawing with a shader that is
 * not finished blocks the whole graphics process, and with it every animation on
 * the page, also the loading screen's: so nothing is drawn before this is done.
 *
 * `frame` is one ordinary frame of the app; while it runs, each render call only
 * compiles, with the render target it would draw into (that is part of a shader's
 * identity). The shadow pass is compiled as well, with the materials it draws with.
 */
export async function warmUp(renderer: WebGLRenderer, frame: () => void, shadowCamera?: Camera): Promise<void> {
  const waits: Promise<unknown>[] = [];
  const real = renderer.render;
  const scratch = new WebGLRenderTarget(4, 4);
  renderer.render = (scene: Object3D, camera: Camera) => {
    const restore = (scene as Scene).isScene ? showAll(scene) : () => undefined;
    try {
      waits.push(renderer.compileAsync(scene, camera));
      if ((scene as Scene).isScene && renderer.shadowMap.enabled) {
        // the shadow pass: the same things, drawn with depth materials into a render target
        const swapped: [Object3D & { material: Material | Material[] }, Material | Material[]][] = [];
        scene.traverse((o) => {
          const mesh = o as Object3D & { material?: Material | Material[]; isMesh?: boolean };
          if (!o.castShadow || !mesh.material) return;
          swapped.push([mesh as Object3D & { material: Material | Material[] }, mesh.material]);
          mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => depthOf(o, m)) : depthOf(o, mesh.material);
        });
        const target = renderer.getRenderTarget();
        renderer.setRenderTarget(scratch);
        try {
          if (swapped.length) waits.push(renderer.compileAsync(scene, shadowCamera ?? camera));
        } finally {
          renderer.setRenderTarget(target);
          for (const [mesh, m] of swapped) mesh.material = m;
        }
      }
    } finally {
      restore();
    }
  };
  try {
    frame();
  } finally {
    renderer.render = real;
  }
  await Promise.all(waits.map((w) => w.catch(() => undefined)));
  scratch.dispose();
  // the depth materials made here are not disposed: that would also drop the shaders the shadow pass shares with them
}
