import './style.css';
import { Clock, DirectionalLight, Scene, Vector3 } from 'three';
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
import { naturalThings } from './world/nature';
import { flowerPositions, STONES, TREES } from './world/layout';
import { loadModels, loadTextures } from './props/assets';
import { PropRegistry } from './props/registry';
import { Commands } from './ui/commands';
import { InputField } from './ui/inputField';
import { SpeechBubble } from './ui/speechBubble';
import { createDebugPanel } from './ui/debugPanel';
import { createProgressLink } from './ui/progressLink';
import { TimeHud } from './ui/timeHud';
import { worldState } from './engine/worldState';
import { buildPrompt } from './ai/promptBuilder';
import { Voice } from './ai/voice';
import { Memory } from './memory/memory';
import { Mind } from './mind/mind';
import { EmoteCues } from './character/emoteCues';
import { Emotes } from './character/emotes';
import { loadCharacter } from './character/characterModel';
import type { Obstacle } from './character/nav';
import { Girl } from './character/girl';
import { DrawnThings } from './draw/drawnThings';
import { Placer } from './draw/placer';
import { DrawingSheet } from './ui/drawingSheet';
import { Hotbar } from './ui/hotbar';
import { createDressButton, createRemoveButton } from './ui/worldButtons';
import type { Thing } from './engine/things';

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
  const [models, character, mind] = await Promise.all([loadModels(BASE, textures), loadCharacter(BASE), Mind.wake()]);
  const memory = await Memory.wake(mind);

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
  props.placeFords();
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

  // ---------------------------------------------------------------- her
  const obstacles: Obstacle[] = props.footprints();
  const sights = props.items.map((i) => i.object.position);
  const drawn = new DrawnThings(obstacles, sights);
  drawn.restore();
  scene.add(drawn.group);
  const nature = naturalThings(props);
  const girl = new Girl(character, {
    start: new Vector3(2.5, 0, -3),
    obstacles,
    sights,
    mind,
    world: {
      things: () => [...drawn.things, ...nature],
      respect: (t, metres) => drawn.setRespect(t, metres),
      bitten: (t) => drawn.bite(t),
      you: () => rig.camera.position,
    },
  });
  scene.add(girl.root);
  rig.follow(girl.root.position);
  const emotes = new Emotes(girl.head);
  scene.add(emotes.group);
  const cues = new EmoteCues(emotes, mind.body, girl.behavior);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    mind.save();
    memory.saveNow();
  });

  // ---------------------------------------------------------------- UI
  const bubble = new SpeechBubble(uiRoot, girl.head);
  const placer = new Placer(renderer.domElement, rig.camera, scene, obstacles, girl.move.position, (kind, x, z) => {
    const thing = drawn.place(kind, x, z);
    memory.shown(thing);
    girl.behavior.notice(thing);
  });
  const hotbar = new Hotbar(uiRoot, {
    onSelect: (kind) => {
      placer.select(kind);
      input.hint(kind ? `click where the ${kind.drawing.name} should stand` : '', kind ? 3500 : 0);
    },
    onDiscard: (kind) => drawn.discard(kind),
    onNew: () => sheet.open(),
  });
  for (const kind of drawn.bar) hotbar.add(kind);
  const sheet = new DrawingSheet(
    uiRoot,
    (drawing) => {
      const kind = drawn.addKind(drawing);
      if (!kind) return;
      hotbar.add(kind);
      hotbar.select(kind); // in hand right away
    },
    (open) => {
      uiRoot.classList.toggle('qi-drawing', open);
      input.enabled = !open;
      rig.controls.enabled = !open;
      if (open) hotbar.select(null);
      else input.focus();
    },
  );
  function takeAway(thing: Thing): void {
    drawn.remove(thing);
    girl.behavior.forget(thing);
  }
  const busy = () => placer.active || sheet.isOpen;
  const remover = createRemoveButton(uiRoot, renderer.domElement, rig.camera, drawn, busy, takeAway);
  const dresser = createDressButton(uiRoot, renderer.domElement, rig.camera, girl, busy, () =>
    sheet.openDressing({
      head: girl.wardrobe.preview,
      worn: () => girl.wardrobe.items,
      put: (wear) => {
        if (!girl.wardrobe.put(wear)) return;
        if (!girl.behavior.asleep) mind.wear(wear.name);
      },
      takeOff: (id) => girl.wardrobe.takeOff(id),
    }),
  );
  const attention = () => ({ inSight: girl.behavior.inSight, focus: girl.behavior.focus });
  const commands = new Commands(
    [
      { name: 'spawn', help: 'draw something new', run: (arg) => sheet.open(arg) },
      {
        name: 'remove',
        help: 'take something away',
        args: () => drawn.things.map((t) => t.name),
        run: (arg) => {
          const gone = drawn.find(arg);
          if (gone) takeAway(gone);
          input.hint(gone ? `the ${gone.name} is gone` : arg ? `there is no "${arg}"` : 'remove what? /remove flower');
        },
      },
    ],
    (known) => input.hint(known),
  );
  const input = new InputField(uiRoot, (text) => {
    if (Commands.is(text)) {
      commands.run(text);
      return;
    }
    worldState.emit('player_said', { text });
    memory.listen(text, attention());
    girl.addressed(rig.camera.position);
    answer(text);
  }, (text) => {
    if (!Commands.is(text)) readAhead(text);
    return commands.suggest(text);
  });

  // ---------------------------------------------------------------- her voice
  const voice = new Voice(BASE);
  const promptFor = (text: string) => buildPrompt(mind, memory, attention(), text);
  let ahead = 0;
  function readAhead(text: string): void {
    window.clearTimeout(ahead);
    if (text.trim()) ahead = window.setTimeout(() => voice.prepare(() => promptFor(text)), 250);
  }
  function answer(text: string): void {
    window.clearTimeout(ahead);
    if (!voice.available) {
      bubble.say('...');
      return;
    }
    voice.answer(() => promptFor(text), {
      emotion: (emotion) => {
        bubble.begin();
        girl.addressed(rig.camera.position);
        worldState.emit('emotion', { emotion });
      },
      text: (t) => bubble.grow(t),
      done: (t, emotion) => {
        bubble.finish();
        if (t) memory.said(t, emotion);
      },
    });
  }
  createDebugPanel(day, post, girl, mind, memory);
  createProgressLink(uiRoot, BASE);
  const hud = new TimeHud(uiRoot, (t) => day.set(t));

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

  (window as unknown as { qualia: unknown }).qualia = { props, scene, rig, day, water, post, falls, renderer, girl, mind, memory, prompt: promptFor, voice, emotes, drawn, hotbar, sheet, worldState };

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    G.uTime.value += dt;
    day.update(dt);
    drawn.update(dt);
    girl.update(dt, rig.camera.position);
    cues.update(dt);
    emotes.update(dt, rig.camera.position);
    rig.update(dt);
    placer.update();
    remover.update(dt, W, H);
    dresser.update(dt, W, H);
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
