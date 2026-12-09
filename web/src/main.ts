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
import { buildPrompt, setContext, type Situation } from './ai/promptBuilder';
import { Voice } from './ai/voice';
import { Initiative } from './ai/initiative';
import { Loading } from './ui/loading';
import { Memory } from './memory/memory';
import { Mind } from './mind/mind';
import { EmoteCues } from './character/emoteCues';
import { Emotes } from './character/emotes';
import { loadCharacter } from './character/characterModel';
import type { Obstacle } from './character/nav';
import { Girl } from './character/girl';
import { DrawnThings, type Kind } from './draw/drawnThings';
import { warmUp } from './render/warmUp';
import { Quality } from './render/quality';
import { Placer } from './draw/placer';
import { DrawingSheet } from './ui/drawingSheet';
import { Hotbar } from './ui/hotbar';
import { createDressButton, createRemoveButton } from './ui/worldButtons';
import type { Thing } from './engine/things';

const BASE = import.meta.env.BASE_URL;
const loading = new Loading();
// her voice starts to download at once, in its own thread
const voice = new Voice(BASE);
voice.onProgress = (p) => loading.setVoice(p);
const voiceSettled = new Promise<void>((resolve) => {
  voice.onSettled = (ready) => {
    if (ready) setContext(voice.context);
    resolve();
  };
});

/** At most this many seconds for reading what was said before, behind the curtain. */
const READ_AT_MOST = 20;

/** A moment for the page to breathe, so the loading screen gets its words out. */
const breathe = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function boot(): Promise<void> {
  const container = document.getElementById('app')!;
  const uiRoot = document.getElementById('ui')!;
  const renderer = createRenderer(container);
  const scene = new Scene();
  const rig = new CameraRig(renderer.domElement, container.clientWidth / container.clientHeight);
  const post = new Post(container.clientWidth * renderer.getPixelRatio(), container.clientHeight * renderer.getPixelRatio());

  const sky = new Sky();
  loading.setWorld(0.05, 'the colours of the island');
  const textures = await loadTextures(BASE);
  loading.setWorld(0.2, 'the trees and stones, her body, her mind');
  scene.add(sky.mesh);
  let parts = 0;
  const waiting = new Set(['the trees and stones', 'her body', 'her mind']);
  const counted = <T>(what: string, p: Promise<T>) =>
    p.then((v) => {
      waiting.delete(what);
      loading.setWorld(0.2 + 0.15 * ++parts, waiting.size ? [...waiting].join(', ') : 'her memories');
      return v;
    });
  const [models, character, mind] = await Promise.all([
    counted('the trees and stones', loadModels(BASE, textures)),
    counted('her body', loadCharacter(BASE)),
    counted('her mind', Mind.wake()),
  ]);
  voice.go();
  const memory = await Memory.wake(mind);
  await breathe();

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
  /** You put a drawing into the world. */
  function showThing(kind: Kind, x: number, z: number): Thing {
    const thing = drawn.place(kind, x, z);
    // she sees it first, so the event already has her words for it ("something small and red")
    girl.behavior.notice(thing);
    memory.shown(thing);
    return thing;
  }
  const placer = new Placer(renderer.domElement, rig.camera, scene, obstacles, girl.move.position, showThing);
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
  const attention = (): Situation => ({
    inSight: girl.behavior.inSight,
    focus: girl.behavior.focus,
    doing: girl.behavior.doing,
    distanceTo: (t) => girl.behavior.distanceTo(t),
  });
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
  /** The timer for reading ahead while you type. */
  let ahead = 0;
  const input = new InputField(uiRoot, (text) => {
    if (Commands.is(text)) {
      commands.run(text);
      return;
    }
    worldState.emit('player_said', { text });
    memory.listen(text, attention());
    girl.addressed(rig.camera.position);
    initiative.answered();
    answer(text);
  }, (text) => {
    if (!Commands.is(text)) readAhead(text);
    return commands.suggest(text);
  });

  // ---------------------------------------------------------------- her voice
  /** `text`: what you just said; null when she speaks by herself. */
  const promptFor = (text: string | null) => buildPrompt(mind, memory, attention(), text);
  function readAhead(text: string): void {
    window.clearTimeout(ahead);
    if (text.trim()) ahead = window.setTimeout(() => voice.prepare(() => promptFor(text)), 250);
  }
  /** She speaks: to answer you (`text`), or by herself (null). */
  function speak(text: string | null): void {
    window.clearTimeout(ahead);
    if (!voice.available) {
      if (text !== null) bubble.say('...');
      return;
    }
    let shown = false;
    voice.answer(() => promptFor(text), {
      emotion: (emotion) => {
        if (text !== null) girl.addressed(rig.camera.position);
        worldState.emit('emotion', { emotion });
      },
      text: (t) => {
        if (!shown) {
          shown = true;
          bubble.begin();
          // she turns to you when she starts to talk by herself
          if (text === null && !girl.behavior.asleep) girl.addressed(rig.camera.position);
        }
        bubble.grow(t);
      },
      done: (t, emotion) => {
        if (shown) bubble.finish();
        if (t) memory.said(t, emotion, attention());
      },
    });
  }
  const answer = (text: string) => speak(text);
  /** The loading screen is gone: before that, nobody would see her speak. */
  let open = false;
  const initiative = new Initiative({
    free: () => open && voice.isReady && !voice.speaking && !girl.behavior.asleep && !input.draft.trim() && !sheet.isOpen,
    sinceTalk: () => (Date.now() - memory.conversation.lastAt) / 1000,
    speak: () => speak(null),
  });
  memory.happenings.listen((h) => initiative.heard(h));
  // you came back while the page was closed: it happened before anyone could listen, and before her voice
  // was awake (on a first load that can take a while), so it counts from when she can speak
  void voiceSettled.then(() => {
    if (voice.isReady && memory.happenings.last('back', 600)) initiative.heard({ at: Date.now(), what: 'back' });
  });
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
  const quality = new Quality(renderer, sun, onResize);

  (window as unknown as { qualia: unknown }).qualia = { props, scene, rig, day, water, post, falls, renderer, girl, mind, memory, prompt: promptFor, voice, emotes, drawn, hotbar, sheet, worldState, initiative, speak, showThing, quality };

  function frame(dt: number): void {
    quality.update();
    initiative.update(dt);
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
  }

  // every shader is compiled before the island is drawn, on the browser's own threads: a shader compiled
  // while drawing would stop all animation on the page, the loading screen's too
  loading.setWorld(0.85, 'the light and the shadows');
  await warmUp(renderer, () => frame(0), sun.shadow.camera).catch((e) => console.warn('warm-up', e));
  loading.setWorld(1);
  (window as unknown as { __warm: string[] }).__warm = renderer.info.programs?.map((p) => p.cacheKey) ?? [];
  renderer.setAnimationLoop(() => frame(Math.min(clock.getDelta(), 0.1)));

  // the curtain stays until she can answer at once: her voice is awake and has read what was said before
  // (the screen says what is loading, how many megabytes and how fast)
  await breathe();
  await voiceSettled;
  if (voice.isReady) {
    loading.reading();
    await new Promise<void>((resolve) => {
      voice.onPrepared = resolve;
      voice.prepare(() => promptFor(null));
      window.setTimeout(resolve, READ_AT_MOST * 1000);
    });
    voice.onPrepared = null;
  }
  voice.onUpgraded = () => voice.prepare(() => promptFor(null));
  open = true;
  await loading.finish();
  quality.on = true;
  input.focus();
}

boot().catch((e) => {
  console.error(e);
  loading.fail(String(e));
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;top:8px;left:8px;color:#a33">${String(e)}</pre>`);
});
