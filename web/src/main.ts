import './style.css';
import { Clock, DirectionalLight, Plane, Raycaster, Scene, Vector2, Vector3 } from 'three';
import { createRenderer } from './render/renderer';
import { G } from './render/globals';
import { Post } from './render/post';
import { CameraRig } from './camera/cameraRig';
import { Sky } from './world/sky';
import { Island } from './world/island';
import { Water } from './world/water';
import { Waterfalls } from './world/waterfall';
import { DayCycle } from './world/dayCycle';
import { Grass } from './world/grass';
import { flowerPositions, STONES, TREES } from './world/layout';
import { waterDepth } from './world/terrainShape';
import { loadModels, loadTextures } from './props/assets';
import { PropRegistry } from './props/registry';
import { InputField } from './ui/inputField';
import { SpeechBubble } from './ui/speechBubble';
import { createDebugPanel } from './ui/debugPanel';
import { TimeHud } from './ui/timeHud';
import { worldState } from './engine/worldState';
import { Bean } from './character/bean';

const BASE = import.meta.env.BASE_URL;

async function boot(): Promise<void> {
  const container = document.getElementById('app')!;
  const uiRoot = document.getElementById('ui')!;
  const renderer = createRenderer(container);
  const scene = new Scene();
  const rig = new CameraRig(renderer.domElement, container.clientWidth / container.clientHeight);
  const post = new Post(container.clientWidth * renderer.getPixelRatio(), container.clientHeight * renderer.getPixelRatio());

  const sky = new Sky();
  const textures = await loadTextures(BASE);
  scene.add(sky.mesh);
  const models = await loadModels(BASE, textures);

  // ---------------------------------------------------------------- the island
  const island = new Island(textures);
  scene.add(island.group);

  const water = new Water(sky);
  scene.add(water.mesh);
  const falls = new Waterfalls(renderer, sky);
  scene.add(falls.group);

  // the premade map: hand-placed trees, stones and flower patches
  const props = new PropRegistry(models);
  for (const t of TREES) props.place('tree', t);
  for (const s of STONES) props.place('stone', s);
  for (const f of flowerPositions()) props.place('flower', f);
  scene.add(props.group);

  const grass = new Grass(textures.tufts, props.footprints().filter((f) => f.kind !== 'flower'));
  scene.add(grass.group);

  const day = new DayCycle(sky.weights);

  // the sun (moon at night): white, intensity 1 — the colour comes from the toon tints
  const sun = new DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  sun.shadow.mapSize.set(coarse ? 2048 : 4096, coarse ? 2048 : 4096);
  const sc = sun.shadow.camera;
  sc.left = -29;
  sc.right = 29;
  sc.top = 29;
  sc.bottom = -29;
  sc.near = 1;
  sc.far = 160;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  // ---------------------------------------------------------------- her (placeholder bean)
  const bean = new Bean(new Vector3(2.5, 0, -3), props.footprints());
  scene.add(bean.root);
  rig.follow(bean.root.position);

  // ---------------------------------------------------------------- UI
  const bubble = new SpeechBubble(uiRoot, bean.head);
  new InputField(uiRoot, (text) => {
    worldState.emit('player_said', { text });
    bubble.say('...');
  });
  createDebugPanel(day, post);
  const hud = new TimeHud(uiRoot, (t) => day.set(t));

  // click on water -> a drop (the simulation reacts)
  const ray = new Raycaster();
  const ndc = new Vector2();
  const waterPlane = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  let downAt = 0;
  renderer.domElement.addEventListener('pointerdown', () => (downAt = performance.now()));
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (performance.now() - downAt > 250) return; // it was a drag
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, rig.camera);
    if (ray.ray.intersectPlane(waterPlane, hit) && waterDepth(hit.x, hit.z) > 0.01) water.sim.drop(hit.x, hit.z, 0.45, 0.22);
  });

  // ---------------------------------------------------------------- loop
  const clock = new Clock();
  let W = container.clientWidth;
  let H = container.clientHeight;
  const onResize = () => {
    W = container.clientWidth;
    H = container.clientHeight;
    renderer.setSize(W, H);
    rig.resize(W / H);
    sky.setView(rig.camera.fov, H * renderer.getPixelRatio());
    const pr = renderer.getPixelRatio();
    post.setSize(W * pr, H * pr);
  };
  window.addEventListener('resize', onResize);
  onResize();

  (window as unknown as { qualia: unknown }).qualia = { props, scene, rig, day, water, post, falls, renderer, bean };

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    G.uTime.value += dt;
    day.update(dt);
    bean.update(dt);
    rig.update(dt);
    water.update(renderer, dt);
    falls.update(renderer, dt, G.uTime.value);
    sun.position.copy(G.uLightDir.value).multiplyScalar(80);
    sun.target.position.set(0, 0, 0);
    sky.follow(rig.camera.position.x, rig.camera.position.y, rig.camera.position.z);
    bubble.update(dt, rig.camera, W, H);
    hud.update(day.time, G.uTime.value);
    post.render(renderer, scene, rig.camera);
  });
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;top:8px;left:8px;color:#a33">${String(e)}</pre>`);
});
