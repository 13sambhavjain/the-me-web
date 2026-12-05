// TRACE ROUTE — the 3D world. Exports `startWorld` (see site/src/types.ts for the contract).
//
// Behaviour notes for the UI layer:
// - Modes: starts in 'attract' (slow cinematic camera drift over the board, car parked on the CPU
//   pad, input ignored, no docking). `setMode('play')` enables driving + the follow camera;
//   `setMode('attract')` returns to the drift (autopilot / boot are cancelled). goto() also
//   switches to play (it has to drive the car).
// - Keys owned by the world in play mode: WASD / arrows (drive, relative to the car: W forward,
//   S brake/reverse, A/D steer), Space (handbrake/drift), V or C (driving view ↔ top view),
//   G (game mode on/off: boost pads, bugs, gates; off by default), T (signal-run time trial; turns game
//   mode on), R (re-seat the car on the nearest trace), H (TesterPresent horn),
//   O (oscilloscope mode), typing "import antigravity". Esc / M / Enter are
//   the UI's (it calls goto(nearId) on Enter). Keys are ignored while a form field has focus or any
//   <dialog open> exists, and while paused.
// - Docking: stop inside a chip's gold pad → boot animation → `portfolio:open`. Testpoints emit
//   `portfolio:open` too (UI shows a toast). Click/tap a chip → autopilot along the traces → open.
// - `portfolio:visited` is emitted for non-testpoint targets only; `visited` lists non-testpoint
//   ids and `total` counts non-testpoint targets.
// - pause()/resume() stop/restart rendering + input (also automatic while document.hidden).
// - The container gets `position: relative` if it is statically positioned; we append an
//   aria-hidden <canvas> plus aria-hidden overlay <div>s (vignette, scanlines, touch joystick).

import {
  AdditiveBlending, Box3, CanvasTexture, Color, DirectionalLight, Group, Fog, HalfFloatType, HemisphereLight, InstancedMesh, Material, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, NeutralToneMapping, Object3D, PerspectiveCamera, PMREMGenerator, Raycaster, Scene, SRGBColorSpace,
  Matrix4, Plane, PlaneGeometry, Sprite, Texture, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {
  BugDetail, GameDetail, NearDetail, OpenDetail, RaceDetail, StartWorld, View, ViewDetail, VisitedDetail, WorldHandle, WorldOptions,
} from '../types';
import { Synth } from './audio';
import { buildWorld, type TargetVis } from './build';
import { Car, type DriveInput } from './car';
import { loadFonts } from './fonts';
import { Cube, LogLine, makeShadows, Pulses, SkidMarks } from './fx';
import { BoostPads, BUG_FIXES, Bugs, Bursts, SignalRun, Sparks, Trail } from './game';
import { Input } from './input';
import { BUS_GAP, BUS_LANE, buildLayout, inRect, roundedRect, TP_R, type Placement, type V2 } from './layout';
import { makeMaterials } from './materials';
import { CSS, PAL } from './palette';
import { Physics } from './physics';
import { clamp, damp, hashStr, lerp, wrapAngle } from './rng';
import { radialTexture } from './textures';

const H = 1 / 60;           // fixed physics step
const STEPS = 8;            // loading steps reported to onProgress

type Mode = 'attract' | 'play';

interface Autopilot { pts: V2[]; cum: number[]; len: number; goal: string; open: boolean; stuck: number; replans: number; s: number; rev: number }

export const startWorld: StartWorld = async (opts: WorldOptions): Promise<WorldHandle> => {
  const { container, data, quality, reducedMotion } = opts;
  let step = 0;
  const progress = () => opts.onProgress?.(++step, STEPS);
  const tick = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
  opts.onProgress?.(0, STEPS);

  // ---------------------------------------------------------------- DOM
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.tabIndex = -1;
  Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%', position: 'absolute', inset: '0', outline: 'none' });
  container.appendChild(canvas);
  const vignette = document.createElement('div');
  vignette.setAttribute('aria-hidden', 'true');
  Object.assign(vignette.style, {
    position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '1',
    background: 'radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 52%, rgba(3,6,5,0.38) 82%, rgba(2,4,3,0.72) 100%)',
    transition: 'background 0.4s',
  } as CSSStyleDeclaration);
  container.appendChild(vignette);

  await loadFonts();
  progress();

  // ---------------------------------------------------------------- layout + renderer
  const L = buildLayout(data.targets);
  const coarse = matchMedia('(pointer: coarse)').matches;
  progress();
  await tick();

  const renderer = new WebGLRenderer({ canvas, antialias: quality === 'low', powerPreference: 'high-performance', alpha: false, stencil: false });
  // Render at the screen's real pixel ratio (up to 2x) so edges and text are crisp on Retina screens;
  // the adaptive loop below lowers it only if the GPU really can't keep up.
  const dprCap = quality === 'high' ? 2 : 1.5;
  let dprScale = 1;
  const baseDpr = () => Math.min(window.devicePixelRatio || 1, dprCap);
  renderer.setPixelRatio(baseDpr());
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const scene = new Scene();
  const bg = new Color(PAL.deep);
  scene.background = bg;
  scene.fog = new Fog(PAL.deep, 90, 230);

  const camera = new PerspectiveCamera(30, 1, 1, 420);
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envTex = pmrem.fromScene(room, 0.04).texture;
  room.traverse((o) => { if ((o as Mesh).isMesh) { (o as Mesh).geometry.dispose(); ((o as Mesh).material as Material).dispose(); } });
  pmrem.dispose();
  scene.environment = envTex;
  scene.environmentIntensity = 0.55;
  const hemi = new HemisphereLight(0xd8ecff, 0x0b0f0d, 0.55);
  scene.add(hemi);
  const key = new DirectionalLight(0xfff0d8, 1.7);
  key.position.set(-30, 60, 25);
  scene.add(key);
  const rim = new DirectionalLight(0x8fd8ff, 0.45);
  rim.position.set(40, 25, -50);
  scene.add(rim);
  progress();
  await tick();

  // ---------------------------------------------------------------- board
  const mats = makeMaterials(quality);
  const built = buildWorld(L, data, quality, mats, aniso);
  scene.add(built.group);
  progress();
  await tick();

  // ---------------------------------------------------------------- physics + dynamic things
  const physics = await Physics.create(L, mats.passive, mats.passiveMetal);
  physics.addTo(scene);
  progress();

  const blobTex = radialTexture('rgba(0,0,0,1)', 'rgba(0,0,0,0)', 128, 0.35);
  const glowTex = radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 64, 0.3);
  const poolTex = radialTexture('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)', 128, 0.4);
  const extraTextures: Texture[] = [blobTex, glowTex, poolTex];
  const shadows = makeShadows(blobTex, physics.shadowCount);
  scene.add(shadows);
  physics.initShadows(shadows);

  const car = new Car(poolTex);
  car.place(L.spawn.x, L.spawn.z, L.spawn.heading);
  scene.add(car.root);

  const laneOff = (BUS_LANE + BUS_GAP) / 2;
  const pulses = new Pulses(glowTex, [
    roundedRect(L.ring.rx + laneOff, L.ring.rz + laneOff, L.ring.r + laneOff, 10),
    roundedRect(L.ring.rx - laneOff, L.ring.rz - laneOff, L.ring.r - laneOff, 10).reverse(),
  ]);
  scene.add(pulses.mesh);
  const skids = new SkidMarks();
  scene.add(skids.mesh);
  const busLog = new LogLine();
  const carLog = new LogLine();
  scene.add(busLog.sprite, carLog.sprite);
  let cube: Cube | null = null;
  if (built.cube) {
    cube = new Cube(built.cube.pos, built.cube.size);
    scene.add(cube.group);
  }
  // pad highlight (shown on the pad you're near)
  const padGlow = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: PAL.cyan, map: glowTex, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 }));
  padGlow.renderOrder = 3;
  scene.add(padGlow);

  // optional game mode (off by default, so the board looks exactly as designed): boost pads, bug hunt,
  // signal-run time trial. All of it lives in one group that is only visible while game mode is on.
  const gameGroup = new Group();
  gameGroup.visible = false;
  const boosts = new BoostPads(L);
  const bugs = new Bugs(L, blobTex);
  const run = new SignalRun(L);
  const trail = new Trail();
  gameGroup.add(boosts.group, bugs.group, run.group, trail.mesh);
  scene.add(gameGroup);
  const gateNodes = run.gates.map((g) => L.graph.splitAt(g, ['trace']));
  // small effects (also used outside game mode, e.g. by the R re-seat)
  const sparks = new Sparks();
  const bursts = new Bursts();
  scene.add(sparks.mesh, bursts.mesh);

  const synth = new Synth();
  synth.setMuted(opts.muted);

  // ---------------------------------------------------------------- post
  let composer: EffectComposer | null = null;
  let bloom: UnrealBloomPass | null = null;
  if (quality === 'high') {
    // at ~2x pixel ratio, 2x MSAA is enough (and half the memory/bandwidth of 4x)
    const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: baseDpr() >= 1.75 ? 2 : 4 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    // Threshold well above lit-surface brightness: only real light sources (LEDs, pulses, boot pins,
    // headlights; colours > 1) glow. At 0.9 the lit car, silkscreen and gold traces bloomed too, which
    // hazed the whole frame and made everything look soft.
    bloom = new UnrealBloomPass(new Vector2(256, 256), 0.55, 0.35, 1.6);
    // with only small light sources glowing, the bloom chain can run at quarter resolution (~4x cheaper)
    const bloomSetSize = bloom.setSize.bind(bloom);
    bloom.setSize = (w: number, h: number) => bloomSetSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }
  progress();

  // ---------------------------------------------------------------- state
  let mode: Mode = 'attract';
  let paused = false;
  let hidden = document.hidden;
  let disposed = false;
  let raf = 0;
  let last = performance.now();
  let acc = 0;
  let time = 0;
  let firstFrame = true;
  let scope = false;
  let shake = 0;
  let lift = 0, liftTarget = 0, floatT = 0;
  let ap: Autopilot | null = null;
  let pendingOpen: string | null = null;
  let booting: TargetVis | null = null;
  let bootT = 0, bootDur = 1, bootForced = false;
  let nearId: string | null = null;
  let wayT = 0;
  let hoverVis: TargetVis | null = null;
  let lastDrive: DriveInput = { throttle: 0, steer: 0, handbrake: false };
  let view: View = 'top';
  let viewK = 0;                       // 0 = top view, 1 = driving view (eased between)
  let chaseYaw = L.spawn.heading;
  let fovKick = 0;
  let stallT = 0, unstickT = 0, unstickSteer = 0, unstickDir = 0;
  let raceTick = 0;
  let gameOn = false;
  const disarmed = new Set<string>();
  const nonTp = L.placements.filter((p) => p.style !== 'testpoint');
  const visited = new Set<string>(opts.visited.filter((id) => L.byId.has(id)));
  // spawn pad is disarmed until the car leaves it
  const spawnPad = L.placements.find((p) => p.style === 'cpu');
  if (spawnPad) disarmed.add(spawnPad.target.id);
  for (const v of built.targets) v.visited = visited.has(v.p.target.id);
  const coverage = () => nonTp.filter((p) => visited.has(p.target.id)).map((p) => p.target.id);

  // camera rig
  const cam = { tx: 0, tz: 6, dist: 95, pitch: 0.92, yaw: 0, ty: 0 };
  const attractCam = (t: number) => {
    const s = reducedMotion ? 0.35 : 1;
    return {
      tx: Math.sin(t * 0.045 * s) * L.half.x * 0.32,
      tz: Math.sin(t * 0.07 * s + 1) * L.half.z * 0.22 + 2,
      dist: (coarse ? 125 : 92) * aspectK(),
      pitch: 0.9 + Math.sin(t * 0.05 * s) * 0.05,
      yaw: Math.sin(t * 0.03 * s) * (reducedMotion ? 0.12 : 0.32),
    };
  };
  function aspectK() {
    const a = camera.aspect || 1.6;
    return a < 1.25 ? clamp(1.35 / a, 1, 2.2) : 1;
  }
  {
    const a = attractCam(0);
    Object.assign(cam, a);
  }

  // ---------------------------------------------------------------- helpers
  const dispatch = <T,>(name: string, detail: T) => window.dispatchEvent(new CustomEvent(name, { detail }));
  const losClear = (a: V2, b: V2) => {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.ceil(d / 0.5);
    for (let i = 1; i < n; i++) {
      const p = { x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n };
      for (const c of L.colliders) if (inRect(p, c, 0.45)) return false;
    }
    return true;
  };
  const sourcesFrom = (x: number, z: number, heading?: number) => {
    const g = L.graph;
    const cands = g.nodes.map((n, i) => ({ i, d: Math.hypot(n.x - x, n.z - z) }))
      .filter((c) => g.adj[c.i].some((ei) => !g.edges[ei].dead))
      .sort((a, b) => a.d - b.d).slice(0, 10);
    const src = new Map<number, number>();
    for (const c of cands) {
      const n = g.nodes[c.i];
      if (c.d > 0.5 && !losClear({ x, z }, n)) continue;
      let cost = c.d * 1.3;
      if (heading !== undefined && c.d > 1) {
        const ang = Math.abs(wrapAngle(Math.atan2(n.x - x, n.z - z) - heading));
        cost += ang > 1.8 ? 3 : 0;
      }
      src.set(c.i, cost);
      if (src.size >= 5) break;
    }
    if (!src.size && cands.length) src.set(cands[0].i, cands[0].d);
    return src;
  };
  const padOf = (p: Placement) => p.pad;
  const inPad = (p: Placement, x: number, z: number, m: number) =>
    p.style === 'testpoint' ? Math.hypot(x - p.pad.x, z - p.pad.z) < TP_R + m : inRect({ x, z }, padOf(p), m);

  const planTo = (goal: Placement): V2[] | null => {
    const g = L.graph;
    const src = sourcesFrom(car.x, car.z, car.heading);
    const { dist, prev } = g.dijkstra(src, goal.node);
    if (!isFinite(dist[goal.node])) return null;
    const ids = g.pathTo(prev, goal.node);
    const pts: V2[] = [{ x: car.x, z: car.z }, ...ids.map((i) => g.nodes[i])];
    return pts;
  };
  const startAutopilot = (id: string, open: boolean) => {
    const p = L.byId.get(id);
    if (!p) return;
    if (inPad(p, car.x, car.z, 0.1) && car.speed < 1.5) {
      ap = null;
      beginBoot(built.byId.get(id)!, true);
      return;
    }
    const pts = planTo(p);
    if (!pts) return;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    ap = { pts, cum, len: cum[cum.length - 1], goal: id, open, stuck: 0, replans: ap?.goal === id ? ap.replans : 0, s: 0, rev: 0 };
    pendingOpen = open ? id : null;
    disarmed.delete(id);
  };

  const enterPlay = () => {
    if (mode === 'play') return;
    mode = 'play';
    canvas.style.touchAction = 'none';
    dispatch<BugDetail>('portfolio:bug', { fixed: bugs.fixed, total: bugs.total, msg: '' });
    dispatch<ViewDetail>('portfolio:view', { view });
    dispatch<GameDetail>('portfolio:game', { on: gameOn });
  };
  const enterAttract = () => {
    if (mode === 'attract') return;
    mode = 'attract';
    canvas.style.touchAction = '';
    canvas.style.cursor = '';
    ap = null;
    pendingOpen = null;
    hoverVis = null;
    if (booting) { booting.boot = -1; booting = null; }
    abortRace();
    input.clear();
    synth.silenceMotor();
    if (nearId !== null) { nearId = null; dispatch<NearDetail>('portfolio:near', { id: null }); }
  };

  // ---------------------------------------------------------------- boot / open
  function beginBoot(vis: TargetVis, forced: boolean) {
    if (booting === vis) return;
    if (booting) booting.boot = -1;
    booting = vis;
    bootT = 0;
    bootForced = forced;
    const tp = vis.p.style === 'testpoint';
    bootDur = reducedMotion ? 0.4 : tp ? 0.6 : 1.15;
    vis.boot = 0;
    const b = vis.p.body;
    const y = Math.max(vis.topY, vis.p.height) + (tp ? 1.8 : 2.6);
    const text = tp ? `${vis.p.ref} · probe OK` : vis.p.target.label;
    busLog.decode(new Vector3(tp ? vis.p.pad.x : b.x, y, tp ? vis.p.pad.z : b.z), hashStr(vis.p.target.id) & 0x7ff, text, bootDur * 0.95, 2.6);
    synth.relay();
    setTimeout(() => { if (booting === vis) synth.boot(); }, bootDur * 300);
  }

  function completeBoot(vis: TargetVis) {
    const id = vis.p.target.id;
    vis.boot = -1;
    vis.flash = 1;
    booting = null;
    disarmed.add(id);
    if (pendingOpen === id) pendingOpen = null;
    const wasVisited = visited.has(id);
    visited.add(id);
    vis.visited = true;
    dispatch<OpenDetail>('portfolio:open', { id });
    if (vis.p.style !== 'testpoint' && !wasVisited) {
      dispatch<VisitedDetail>('portfolio:visited', { id, visited: coverage(), total: nonTp.length });
      if (coverage().length === nonTp.length) celebrate();
    }
    synth.chime();
    wayT = 0;
  }

  let celebrateT = 0;
  function celebrate() {
    celebrateT = 4;
    const c = L.placements.find((p) => p.style === 'cpu');
    carLog.say(new Vector3(c ? c.body.x : car.x, 4.2, c ? c.body.z : car.z), 'All tests passed ✓  coverage 100%', 3.5, CSS.gold);
  }

  // ---------------------------------------------------------------- input
  const ray = new Raycaster();
  const ndc = new Vector2();
  const pickAt = (cx: number, cy: number): TargetVis | null => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    let best: TargetVis | null = null, bd = Infinity;
    const hit = new Vector3();
    for (const v of built.targets) {
      const box: Box3 = v.pick;
      if (ray.ray.intersectBox(box, hit)) {
        const d = hit.distanceTo(ray.ray.origin);
        if (d < bd) { bd = d; best = v; }
      }
    }
    return best;
  };
  const input = new Input(canvas, container, {
    canTakeKeys: () => mode === 'play' && !paused && !hidden && !document.querySelector('dialog[open]'),
    onDriveKey: () => { if (ap) { ap = null; pendingOpen = null; } },
    onAction: (a) => {
      if (a === 'horn') horn();
      else if (a === 'scope') setScope(!scope);
      else if (a === 'antigravity') antigravity();
      else if (a === 'view') setView(view === 'top' ? 'chase' : 'top');
      else if (a === 'race') toggleRace();
      else if (a === 'reset') resetCar();
      else if (a === 'game') setGame(!gameOn);
    },
    onTap: (x, y) => {
      if (mode !== 'play' || run.active) return;
      const v = pickAt(x, y);
      if (v) startAutopilot(v.p.target.id, true);
    },
    onHover: (x, y) => {
      if (paused || mode !== 'play') { hoverVis = null; canvas.style.cursor = ''; return; }
      const v = pickAt(x, y);
      hoverVis = v;
      canvas.style.cursor = v ? 'pointer' : '';
    },
    canPoint: () => mode === 'play' && !paused,
  });

  function horn() {
    synth.horn();
    const msg = '0x3E TesterPresent → 0x7E positive response';
    carLog.say(new Vector3(car.x, 2.6 + lift, car.z), msg, 1.6, CSS.amber);
    // console-style log for the curious
    console.log('%c[can0] 7DF  [2]  02 3E 00   → 7E8 [2] 02 7E 00  TesterPresent: positive response', `color:${CSS.cyan};font-family:monospace`);
  }

  function antigravity() {
    physics.antigravity();
    floatT = 5;
    liftTarget = 1.4;
    carLog.say(new Vector3(car.x, 3, car.z), '>>> import antigravity', 2.2, CSS.cyan);
    synth.chime();
  }

  function setView(v: View) {
    if (v === view) return;
    view = v;
    chaseYaw = car.heading;
    dispatch<ViewDetail>('portfolio:view', { view });
  }

  /** R: put the car back on the nearest trace, facing along it (for when it is wedged somewhere). */
  function resetCar() {
    const hit = L.graph.nearestOnEdges({ x: car.x, z: car.z });
    if (!hit) return;
    const e = L.graph.edges[hit.edge];
    const a = L.graph.nodes[e.a], b = L.graph.nodes[e.b];
    let h = Math.atan2(b.x - a.x, b.z - a.z);
    if (Math.abs(wrapAngle(h - car.heading)) > Math.PI / 2) h = wrapAngle(h + Math.PI);
    car.place(hit.x, hit.z, h);
    ap = null; pendingOpen = null; stallT = 0; unstickT = 0;
    bursts.add(hit.x, hit.z, PAL.cyan, 3.5);
    sparks.emit(hit.x, 0.3, hit.z, 10, PAL.cyan, 4, 3);
    carLog.say(new Vector3(hit.x, 2.6, hit.z), 'probe re-seated on the trace', 1.2, CSS.cyan);
  }

  /** Game mode on/off: shows the boost pads, bugs and time-trial gates (and makes the gate posts solid). */
  function setGame(on: boolean) {
    if (on === gameOn) return;
    gameOn = on;
    gameGroup.visible = on;
    if (on) L.colliders.push(...run.postColliders);
    else {
      abortRace();
      for (const c of run.postColliders) { const i = L.colliders.indexOf(c); if (i >= 0) L.colliders.splice(i, 1); }
    }
    dispatch<GameDetail>('portfolio:game', { on });
    if (on && mode === 'play') {
      carLog.say(new Vector3(car.x, 2.6 + lift, car.z), 'game mode · 8 bugs loose · T = time trial', 2.2, CSS.cyan);
    }
  }

  // ---------------------------------------------------------------- signal run (time trial)
  const raceDetail = (phase: RaceDetail['phase'], extra: Partial<RaceDetail> = {}): RaceDetail =>
    ({ phase, time: run.time, gate: run.next, gates: run.gates.length, best: run.best, ...extra });
  const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

  function abortRace() {
    if (!run.active) return;
    run.abort();
    dispatch<RaceDetail>('portfolio:race', raceDetail('abort'));
  }

  function toggleRace() {
    if (mode !== 'play') return;
    if (!gameOn) setGame(true);
    if (run.active) {
      abortRace();
      carLog.say(new Vector3(car.x, 2.6, car.z), 'signal run aborted', 1.2, CSS.muted);
      return;
    }
    ap = null; pendingOpen = null; stallT = 0; unstickT = 0;
    if (booting) { booting.boot = -1; booting = null; }
    car.place(run.start.x, run.start.z, run.start.heading);
    chaseYaw = car.heading;
    run.begin();
    synth.beep();
    carLog.say(new Vector3(car.x, 2.6, car.z), 'signal run · 3', 0.9, CSS.amber);
    dispatch<RaceDetail>('portfolio:race', raceDetail('countdown', { time: 3 }));
  }

  function updateGame(dt: number) {
    fovKick = Math.max(0, fovKick - dt * 1.1);
    if (gameOn) {
      // boost pads
      if (mode === 'play' && lift < 0.3) {
        const bp = boosts.check(car.x, car.z, car.vx, car.vz, dt);
        if (bp) {
          car.boost(1.3);
          synth.boost();
          sparks.emit(car.x, 0.2, car.z, 12, PAL.cyan, 5, 2);
          fovKick = 1;
          shake = Math.max(shake, 0.12);
        }
      }
      boosts.update(dt, time);
      trail.update(dt, car.boostT > 0.05 && lift < 0.3, car.root.position.x, car.root.position.z, car.root.rotation.y);

      // bug hunt
      const fixedNow = bugs.update(dt, time, { x: car.x, z: car.z, speed: car.speed, lift }, mode === 'play');
      for (const i of fixedNow) {
        const b = bugs.bugs[i];
        const msg = BUG_FIXES[i % BUG_FIXES.length];
        sparks.emit(b.x, 0.3, b.z, 18, PAL.red, 5, 4);
        sparks.emit(b.x, 0.3, b.z, 8, PAL.gold, 3, 5);
        bursts.add(b.x, b.z, PAL.gold, 3, 0.4);
        synth.squash();
        shake = Math.max(shake, 0.1);
        const all = bugs.fixed === bugs.total;
        carLog.say(new Vector3(car.x, 2.6 + lift, car.z), all ? 'all bugs fixed · 0 known issues ✓' : `${msg} ✓`, 2.2, CSS.gold);
        dispatch<BugDetail>('portfolio:bug', { fixed: bugs.fixed, total: bugs.total, msg });
      }

      // signal run
      for (const e of run.update(dt, time, car.x, car.z)) {
        const at = new Vector3(car.x, 2.6 + lift, car.z);
        if (e.type === 'count') {
          synth.beep();
          carLog.say(at, `signal run · ${e.n}`, 0.9, CSS.amber);
          dispatch<RaceDetail>('portfolio:race', raceDetail('countdown', { time: e.n }));
        } else if (e.type === 'go') {
          synth.beep(true);
          carLog.say(at, 'GO', 0.9, CSS.cyan);
          raceTick = 0;
          dispatch<RaceDetail>('portfolio:race', raceDetail('running'));
          wayT = 0;
        } else if (e.type === 'gate') {
          const g = run.gates[e.gate - 1];
          synth.gate();
          sparks.emit(g.x, 1.0, g.z, 14, PAL.cyan, 4, 3);
          carLog.say(at, `gate ${e.gate}/${e.gates} · ${fmtTime(e.time)}`, 1.2, CSS.cyan);
          dispatch<RaceDetail>('portfolio:race', raceDetail('gate', { gate: e.gate, time: e.time }));
          wayT = 0;
        } else if (e.type === 'finish') {
          const g = run.gates[run.gates.length - 1];
          synth.finish(e.isBest);
          sparks.emit(g.x, 1.0, g.z, 30, PAL.gold, 6, 6);
          bursts.add(g.x, g.z, PAL.gold, 7, 0.7);
          carLog.say(at, `signal run ${fmtTime(e.time)}${e.isBest ? ' · new best ✓' : ` · best ${fmtTime(e.best ?? e.time)}`}`, 3, CSS.gold);
          dispatch<RaceDetail>('portfolio:race', raceDetail('finish', { time: e.time, best: e.best, isBest: e.isBest, gate: run.gates.length }));
          wayT = 0;
        }
      }
      if (run.phase === 'running') {
        raceTick -= dt;
        if (raceTick <= 0) { raceTick = 0.1; dispatch<RaceDetail>('portfolio:race', raceDetail('running')); }
      }
    }
    sparks.update(dt);
    bursts.update(dt);
  }

  // ---------------------------------------------------------------- oscilloscope mode
  const scopeWire = new MeshBasicMaterial({ color: 0x3dff9a, wireframe: true, transparent: true, opacity: 0.5, depthWrite: true });
  const scopeBoard = new MeshBasicMaterial({ color: 0x020604 });
  const swapped = new Map<Object3D, Material | Material[]>();
  const scanlines = document.createElement('div');
  scanlines.setAttribute('aria-hidden', 'true');
  Object.assign(scanlines.style, {
    position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '1', display: 'none', mixBlendMode: 'screen',
    background: 'repeating-linear-gradient(0deg, rgba(61,255,154,0.05) 0px, rgba(61,255,154,0.05) 1px, transparent 1px, transparent 3px), radial-gradient(ellipse at center, rgba(61,255,154,0.08), rgba(0,0,0,0) 70%)',
  } as CSSStyleDeclaration);
  container.appendChild(scanlines);
  function setScope(on: boolean) {
    scope = on;
    if (on) {
      scene.traverse((o) => {
        if (o instanceof Sprite) return;
        const m = o as Mesh;
        if (!m.isMesh) return;
        const mat = m.material as Material;
        if (built.targets.some((t) => t.label === m)) return;
        if (m.name === 'silkscreen') return;                 // white ink stays: reads like a schematic
        if ((mat as MeshBasicMaterial).blending === AdditiveBlending) return;
        swapped.set(m, m.material);
        m.material = m === built.boardMesh ? scopeBoard : scopeWire;
      });
      scene.background = new Color(0x010302);
      (scene.fog as Fog).color.set(0x010302);
      if (bloom) bloom.enabled = false;
      scanlines.style.display = 'block';
    } else {
      swapped.forEach((mat, o) => { (o as Mesh).material = mat; });
      swapped.clear();
      scene.background = viewK > 0.5 ? skyTex : bg;
      (scene.fog as Fog).color.copy(viewK > 0.5 ? horizonC : new Color(PAL.deep));
      if (bloom) bloom.enabled = bloomAllowed;
      scanlines.style.display = 'none';
    }
  }
  let bloomAllowed = true;

  // ---------------------------------------------------------------- resize / visibility
  const resize = () => {
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const pr = baseDpr() * dprScale;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    if (composer) { composer.setPixelRatio(pr); composer.setSize(w, h); }
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();
  const onVis = () => {
    hidden = document.hidden;
    if (hidden) { stopLoop(); input.clear(); synth.silenceMotor(); } else startLoop();
  };
  document.addEventListener('visibilitychange', onVis);
  const onLost = (e: Event) => { e.preventDefault(); stopLoop(); };
  const onRestored = () => startLoop();
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  // ---------------------------------------------------------------- per-frame updates
  const tmpC = new Color();
  const cyanC = new Color(PAL.cyan), goldC = new Color(PAL.gold), amberC = new Color(PAL.amber), redC = new Color(PAL.red);
  const silkC = new Color(PAL.silk);

  /**
   * Turn a desired world-space direction into throttle/steer (mouse-hold and joystick driving).
   * Target just behind the car: back straight up to it. Target behind but further: a short reversing
   * turn (J-turn) until the nose points at it, then drive forward, so it never needs room in front.
   */
  function towards(dx: number, dz: number, mag: number, near = Infinity): DriveInput {
    const desired = Math.atan2(dx, dz);
    const diff = wrapAngle(desired - car.heading);
    if (Math.abs(diff) > 2.3 && near < 3.5 && car.forward < 2) {
      const rear = wrapAngle(diff - Math.PI);           // swing the tail toward the target
      return { throttle: -0.6, steer: clamp(rear * 1.9, -1, 1), handbrake: false };
    }
    if (Math.abs(diff) > 1.9 && car.forward < 1.5 && jturnT < 1.4) {
      jturnT += frameDt;
      return { throttle: -0.8 * Math.max(0.6, mag), steer: Math.sign(diff), handbrake: false };
    }
    if (car.forward > 2 || Math.abs(diff) < 1.2) jturnT = 0;
    return { throttle: mag * (Math.abs(diff) > 1.6 ? 0.55 : 1), steer: clamp(-diff * 1.9, -1, 1), handbrake: false };
  }
  let jturnT = 0, frameDt = 1 / 60;

  /**
   * Assisted driving only (mouse, joystick, autopilot): if the car is pushing against something and
   * not moving, back off (or pull forward) for a moment with the wheels turned so the nose swings
   * toward where it wanted to go, then carry on. Keyboard drivers have S for that.
   */
  function unstick(d: DriveInput, dt: number): DriveInput {
    if (unstickT > 0) {
      unstickT -= dt;
      return { throttle: 0.9 * unstickDir, steer: unstickSteer, handbrake: false };
    }
    const pushingFwd = d.throttle > 0.3 && car.forward < 0.6;
    const pushingRev = d.throttle < -0.3 && car.forward > -0.6 && car.forward < 0.3;
    if (pushingFwd || pushingRev) stallT += dt; else stallT = Math.max(0, stallT - dt * 2);
    if (stallT > 0.5) {
      stallT = 0;
      unstickT = 0.7;
      unstickDir = pushingFwd ? -1 : 1;
      unstickSteer = -(Math.sign(d.steer) || (Math.random() < 0.5 ? -1 : 1));
    }
    return d;
  }
  const camDir = new Vector3();
  const groundPlane = new Plane(new Vector3(0, 1, 0), 0);
  const hitPt = new Vector3();

  // Mouse-wheel / trackpad zoom in play mode (clamped so the board stays legible).
  let zoom = 1;
  const onWheel = (e: WheelEvent) => {
    if (mode !== 'play' || paused) return;
    e.preventDefault();
    zoom = clamp(zoom * Math.exp(e.deltaY * 0.0012), 0.6, 1.9);
  };
  canvas.addEventListener('wheel', onWheel, { passive: false });

  function updateDriveInput(dt: number): DriveInput {
    frameDt = dt;
    const none: DriveInput = { throttle: 0, steer: 0, handbrake: false };
    if (mode !== 'play' || run.locked) { stallT = unstickT = 0; return none; }
    if (ap && !input.anyDriveKey) return unstick(autopilotInput(dt), dt);
    // keyboard: classic car controls, relative to the car
    const keys = input.keyAxes();
    if (keys) { stallT = unstickT = jturnT = 0; return { throttle: keys.throttle, steer: keys.steer, handbrake: input.handbrake }; }
    if (input.joy.active) {
      const jx = input.joy.x, jy = input.joy.y;
      const mag = Math.min(1, Math.hypot(jx, jy));
      if (mag < 0.15) return none;
      // stick direction is screen-relative: map it through the camera (top view: screen up = -z)
      camera.getWorldDirection(camDir);
      const fl = Math.hypot(camDir.x, camDir.z) || 1;
      const fx = camDir.x / fl, fz = camDir.z / fl;
      return unstick(towards(-fz * jx - fx * jy, fx * jx - fz * jy, mag), dt);
    }
    const mh = input.mouseHold();
    if (mh) {
      const r = canvas.getBoundingClientRect();
      ndc.set(((mh.x - r.left) / r.width) * 2 - 1, -((mh.y - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      if (ray.ray.intersectPlane(groundPlane, hitPt)) {
        const dx = hitPt.x - car.x, dz = hitPt.z - car.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 1.2) return unstick(towards(dx, dz, clamp(dist / 6, 0.35, 1), dist), dt);
      }
      stallT = unstickT = 0;
      return none;
    }
    stallT = unstickT = jturnT = 0;
    return { throttle: 0, steer: 0, handbrake: input.handbrake };
  }

  function autopilotInput(dt: number): DriveInput {
    const a = ap!;
    // progress along path: closest point at or beyond current s
    let bestS = a.s, bestD = Infinity;
    for (let i = 1; i < a.pts.length; i++) {
      if (a.cum[i] < a.s - 0.5) continue;
      const p0 = a.pts[i - 1], p1 = a.pts[i];
      const dx = p1.x - p0.x, dz = p1.z - p0.z;
      const l2 = dx * dx + dz * dz || 1e-6;
      const t = clamp(((car.x - p0.x) * dx + (car.z - p0.z) * dz) / l2, 0, 1);
      const d = Math.hypot(p0.x + dx * t - car.x, p0.z + dz * t - car.z);
      if (d < bestD - 1e-4) { bestD = d; bestS = a.cum[i - 1] + Math.sqrt(l2) * t; }
      if (a.cum[i - 1] > a.s + 12) break;
    }
    a.s = Math.max(a.s, bestS);
    const remaining = a.len - a.s;
    const sp = Math.abs(car.forward);
    const look = clamp(1.8 + sp * 0.3, 1.8, 5.5);
    const at = (s: number) => {
      s = clamp(s, 0, a.len);
      let i = 1;
      while (i < a.cum.length - 1 && a.cum[i] < s) i++;
      const p0 = a.pts[i - 1], p1 = a.pts[i];
      const t = (s - a.cum[i - 1]) / (a.cum[i] - a.cum[i - 1] || 1);
      return { x: p0.x + (p1.x - p0.x) * t, z: p0.z + (p1.z - p0.z) * t };
    };
    const tgt = at(a.s + look);
    const desired = Math.atan2(tgt.x - car.x, tgt.z - car.z);
    const diff = wrapAngle(desired - car.heading);
    // corner speed: biggest heading change in the next few units
    let maxTurn = 0;
    const h0 = at(a.s + 0.5), h1 = at(a.s + 3), h2 = at(a.s + 7);
    const a1 = Math.atan2(h1.x - h0.x, h1.z - h0.z), a2 = Math.atan2(h2.x - h1.x, h2.z - h1.z);
    maxTurn = Math.abs(wrapAngle(a2 - a1));
    let vT = Math.min(12.5, lerp(12.5, 5, clamp(maxTurn / 1.4, 0, 1)), Math.sqrt(2 * 16 * Math.max(0, remaining - 0.2)) * 0.8);
    if (Math.abs(diff) > 1.0) vT = Math.min(vT, 4);
    // path starts behind the car (e.g. parked nose-in on a pad): reverse out with full lock (J-turn)
    if (Math.abs(diff) > 1.9 && car.forward < 1.5 && a.rev < 1.4 && remaining > 2) {
      a.rev += dt;
      return { throttle: -0.85, steer: Math.sign(diff) || 1, handbrake: false };
    }
    const end = remaining < 0.45;
    const throttle = end ? (car.forward > 0.2 ? -1 : 0) : clamp((vT - car.forward) * 0.5, -1, 1);
    return { throttle, steer: clamp(-diff * 2.2, -1, 1), handbrake: false };
  }

  function updateAutopilotState(dt: number) {
    if (!ap) return;
    const goal = L.byId.get(ap.goal)!;
    const remaining = ap.len - ap.s;
    if ((remaining < 0.6 || inPad(goal, car.x, car.z, -0.25)) && car.speed < 0.6) {
      const g = ap.goal, open = ap.open;
      ap = null;
      if (open) beginBoot(built.byId.get(g)!, true);
      return;
    }
    if (car.speed < 0.6 && remaining > 1) ap.stuck += dt; else ap.stuck = Math.max(0, ap.stuck - dt);
    if (ap.stuck > 1.6) {
      ap.replans++;
      if (ap.replans > 3) {
        // give it a gentle nudge along the path (rare: wedged between parts)
        const p = ap.pts[Math.min(ap.pts.length - 1, Math.max(1, ap.cum.findIndex((c) => c > ap!.s + 2)))];
        car.place(p.x, p.z, car.heading);
        ap.replans = 0;
      }
      startAutopilot(ap.goal, ap.open);
    }
  }

  function updateDocking(dt: number) {
    if (mode !== 'play') return;
    if (run.active) {
      if (nearId !== null) { nearId = null; dispatch<NearDetail>('portfolio:near', { id: null }); }
      if (booting) { booting.boot = -1; booting = null; }
      const pm = padGlow.material as MeshBasicMaterial;
      pm.opacity += (0 - pm.opacity) * damp(6, dt);
      return;
    }
    // re-arm pads the car has left
    for (const id of [...disarmed]) {
      const p = L.byId.get(id)!;
      if (!inPad(p, car.x, car.z, 1.2)) disarmed.delete(id);
    }
    let inside: Placement | null = null;
    for (const p of L.placements) if (inPad(p, car.x, car.z, p.style === 'testpoint' ? 0.35 : 0.15)) { inside = p; break; }
    if (!booting && inside && !disarmed.has(inside.target.id) && car.speed < 0.8 && !ap) {
      beginBoot(built.byId.get(inside.target.id)!, false);
    }
    if (booting) {
      const p = booting.p;
      if (!bootForced && !inPad(p, car.x, car.z, 0.6)) {
        booting.boot = -1; booting = null;
      } else {
        bootT += dt;
        booting.boot = Math.min(1, bootT / bootDur);
        if (bootT >= bootDur) completeBoot(booting);
      }
    }
    // near
    let best: Placement | null = null, bd = Infinity;
    for (const p of L.placements) {
      const d = Math.hypot(car.x - p.pad.x, car.z - p.pad.z);
      const lim = p.style === 'testpoint' ? 3 : 6.5;
      if (d < lim && d < bd) { bd = d; best = p; }
    }
    const id = best ? best.target.id : null;
    if (id !== nearId) {
      nearId = id;
      dispatch<NearDetail>('portfolio:near', { id });
    }
    // pad highlight
    const pm = padGlow.material as MeshBasicMaterial;
    if (best && best.style !== 'testpoint') {
      const pad = best.pad;
      padGlow.position.set(pad.x, 0.04, pad.z);
      padGlow.scale.set(pad.w * 1.9, 1, pad.d * 1.9);
      const k = 0.18 + (inside === best ? 0.25 : 0) + Math.sin(time * 4) * 0.05;
      pm.opacity += (k - pm.opacity) * damp(6, dt);
    } else pm.opacity += (0 - pm.opacity) * damp(6, dt);
  }

  function updateWayfinding(dt: number) {
    wayT -= dt;
    if (wayT > 0) return;
    wayT = 0.35;
    if (run.active) {
      const gi = Math.min(run.next, run.gates.length - 1);
      const { prev } = L.graph.dijkstra(sourcesFrom(car.x, car.z, car.heading), gateNodes[gi]);
      const ids = L.graph.pathTo(prev, gateNodes[gi]);
      pulses.setPath([{ x: car.x, z: car.z }, ...ids.map((i) => L.graph.nodes[i]), run.gates[gi]]);
      return;
    }
    if (ap) { pulses.setPath(ap.pts.slice(0).map((p, i) => (i === 0 ? { x: car.x, z: car.z } : p))); return; }
    const remaining = nonTp.filter((p) => !visited.has(p.target.id));
    if (!remaining.length) { pulses.setPath(null); return; }
    const src = sourcesFrom(car.x, car.z);
    const { dist, prev } = L.graph.dijkstra(src);
    let best: Placement | null = null, bd = Infinity;
    for (const p of remaining) {
      if (inPad(p, car.x, car.z, 0.5)) continue;
      if (dist[p.node] < bd) { bd = dist[p.node]; best = p; }
    }
    if (!best) { pulses.setPath(null); return; }
    const ids = L.graph.pathTo(prev, best.node);
    pulses.setPath([{ x: car.x, z: car.z }, ...ids.map((i) => L.graph.nodes[i])]);
  }

  function updateTargetsVisual(dt: number) {
    let gullDirty = false, headDirty = false;
    for (let ti = 0; ti < built.targets.length; ti++) {
      const v = built.targets[ti];
      v.flash = Math.max(0, v.flash - dt * 0.6);
      v.hover += ((hoverVis === v ? 1 : 0) - v.hover) * damp(10, dt);
      // label tint
      if (v.labelMat) {
        if (v.boot >= 0) tmpC.copy(cyanC).multiplyScalar(1.3 + Math.sin(time * 30) * 0.3);
        else if (v.visited) tmpC.copy(goldC).multiplyScalar(1.25 + v.flash * 1.5);
        else tmpC.copy(silkC).multiplyScalar(0.8);
        tmpC.multiplyScalar(1 + v.hover * 0.35);
        v.labelMat.color.lerp(tmpC, damp(10, dt));
      }
      // pins
      const animate = v.boot >= 0 || v.flash > 0 || v._pinState !== (v.visited ? 2 : 1);
      if (!animate) continue;
      const pins: [number[], InstancedMesh, Color[]][] = [[v.gull, built.gull, built.gullBase], [v.header, built.header, built.headerBase]];
      const total = v.gull.length + v.header.length;
      let k = 0;
      for (const [list, im, base] of pins) {
        for (const idx of list) {
          const order = total ? k / total : 0;
          k++;
          if (v.boot >= 0) {
            const lit = v.boot * 1.25 - order;
            if (lit > 0) tmpC.copy(cyanC).multiplyScalar(1 + 2.6 * Math.max(0, 1 - lit * 1.5) + 0.5);
            else tmpC.copy(base[idx]);
          } else if (v.visited) {
            tmpC.copy(goldC).multiplyScalar(1.12 + v.flash * 1.8);
          } else tmpC.copy(base[idx]);
          im.setColorAt(idx, tmpC);
        }
        if (list.length) { if (im === built.gull) gullDirty = true; else headDirty = true; }
      }
      v._pinState = v.boot >= 0 || v.flash > 0 ? 0 : v.visited ? 2 : 1;
    }
    if (gullDirty && built.gull.instanceColor) built.gull.instanceColor.needsUpdate = true;
    if (headDirty && built.header.instanceColor) built.header.instanceColor.needsUpdate = true;

    // LEDs + halos
    const leds = built.leds, halos = built.halos;
    for (let i = 0; i < built.ledPos.length; i++) {
      const kind = built.ledKind[i];
      const owner = built.ledOwner[i] >= 0 ? built.targets[built.ledOwner[i]] : null;
      let base = amberC, glow = 0, halo = 0;
      if (kind === 'power') { base = redC; glow = 1.6; halo = 0.35; }
      else if (kind === 'heartbeat') {
        const ph = (time * 1.1) % 1;
        const on = ph < 0.08 || (ph > 0.16 && ph < 0.24) ? 1 : 0;
        base = amberC; glow = on * 2.2; halo = on * 0.4;
      } else if (owner) {
        if (owner.boot >= 0) { base = cyanC; const b = (Math.sin(time * 40) > 0 ? 1 : 0.2); glow = 2.6 * b; halo = 0.6 * b; }
        else if (owner.visited) { base = goldC; glow = 1.5 + owner.flash * 2; halo = kind === 'tp' ? 0.55 + owner.flash : 0.38 + owner.flash * 0.6; }
        else if (kind === 'tp') { base = cyanC; glow = 0; halo = 0.1 + 0.07 * Math.sin(time * 2 + i); }
        else { base = amberC; const b = 0.5 + 0.5 * Math.sin(time * 2.4 + i * 1.7); glow = 0.6 + b * 1.4; halo = 0.12 + b * 0.22; }
        if (celebrateT > 0 && kind !== 'tp') { base = Math.sin(time * 12 + i) > 0 ? goldC : cyanC; glow = 2.5; halo = 0.6; }
      }
      tmpC.copy(base).multiplyScalar(1 + glow);
      leds.setColorAt(i, tmpC);
      tmpC.copy(base).multiplyScalar(halo);
      halos.setColorAt(i, tmpC);
    }
    if (leds.instanceColor) leds.instanceColor.needsUpdate = true;
    if (halos.instanceColor) halos.instanceColor.needsUpdate = true;
  }

  function updateCamera(dt: number) {
    let goal: { tx: number; tz: number; dist: number; pitch: number; yaw: number };
    let lambda: number;
    if (mode === 'attract') {
      goal = attractCam(time);
      lambda = 0.8;
    } else {
      const sp = car.speed;
      const lead = reducedMotion ? 0.12 : 0.26;
      const lx = clamp(car.vx * lead, -4, 4), lz = clamp(car.vz * lead, -4, 4);
      const base = (coarse ? 36 : 31) * aspectK() * zoom;
      goal = { tx: car.x + lx, tz: car.z + lz, dist: base + sp * 0.35, pitch: 0.98, yaw: 0 };
      lambda = reducedMotion ? 2.2 : 3.2;
    }
    const k = damp(lambda, dt);
    cam.tx += (goal.tx - cam.tx) * k;
    cam.tz += (goal.tz - cam.tz) * k;
    cam.dist += (goal.dist - cam.dist) * damp(lambda * 0.7, dt);
    cam.pitch += (goal.pitch - cam.pitch) * damp(lambda * 0.7, dt);
    cam.yaw += wrapAngle(goal.yaw - cam.yaw) * damp(lambda * 0.7, dt);
    cam.ty += ((mode === 'play' ? lift * 0.5 : 0) - cam.ty) * k;
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    camPos.set(cam.tx + Math.sin(cam.yaw) * cp * cam.dist, cam.ty + sp * cam.dist, cam.tz + Math.cos(cam.yaw) * cp * cam.dist);
    camTgt.set(cam.tx, cam.ty, cam.tz);

    // driving view: low and behind the car, blended in/out from the top view
    const want = mode === 'play' && view === 'chase' ? 1 : 0;
    viewK += (want - viewK) * damp(reducedMotion ? 9 : 2.6, dt);
    if (Math.abs(viewK - want) < 0.002) viewK = want;
    const e = viewK * viewK * (3 - 2 * viewK);
    if (e > 0) {
      chaseYaw += wrapAngle(car.heading - chaseYaw) * damp(reducedMotion ? 3 : 4.5, dt);
      const p = car.root.position, v = car.speed;
      const portrait = Math.pow(aspectK(), 0.6);    // narrow screens: pull back so the car isn't huge
      const back = (6.6 + v * 0.1) * zoom * portrait, up = 3.5 * zoom * portrait + v * 0.03;
      const sx = Math.sin(chaseYaw), sz = Math.cos(chaseYaw);
      chasePos.set(p.x - sx * back, p.y + up, p.z - sz * back);
      chaseTgt.set(p.x + sx * 7, p.y + 0.5, p.z + sz * 7);
      camPos.lerp(chasePos, e);
      camTgt.lerp(chaseTgt, e);
    } else chaseYaw = car.heading;
    camera.position.copy(camPos);
    if (shake > 0.001 && !reducedMotion) {
      camera.position.x += (Math.random() - 0.5) * shake;
      camera.position.y += (Math.random() - 0.5) * shake * 0.6;
      camera.position.z += (Math.random() - 0.5) * shake;
    }
    shake *= Math.exp(-dt * 9);
    camera.lookAt(camTgt);
    const fov = 30 + 30 * e + fovKick * (reducedMotion ? 0 : 9) * e;
    if (Math.abs(fov - camera.fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    const fog = scene.fog as Fog;
    fog.near = lerp(90, 30, e); fog.far = lerp(230, 118, e);
    // at grazing angles the clear-coat reflections turn the black mask grey: damp them in the driving view
    scene.environmentIntensity = lerp(0.55, 0.2, e);
    const board = mats.board as MeshPhysicalMaterial;
    // (clearcoat stays > 0: crossing 0 would recompile the shader mid-transition)
    if (board.isMeshPhysicalMaterial) board.clearcoat = lerp(0.55, 0.01, e);
    board.roughness = lerp(boardRough, 0.86, e);
    board.envMapIntensity = lerp(0.55, 0.25, e);
    if (!scope) {
      const sky = e > 0.5;
      if (sky && scene.background !== skyTex) { scene.background = skyTex; fog.color.copy(horizonC); }
      else if (!sky && scene.background === skyTex) { scene.background = bg; fog.color.set(PAL.deep); }
    }
    const ls = lerp(1, 0.4, e);
    busLog.setScale(ls); carLog.setScale(ls);
  }
  const camPos = new Vector3(), camTgt = new Vector3(), chasePos = new Vector3(), chaseTgt = new Vector3();
  // driving-view sky: near-black overhead, a faint lab glow at the horizon (= fog colour, so the board fades into it)
  const boardRough = (mats.board as MeshPhysicalMaterial).roughness;
  const horizonC = new Color(0x121b17);
  const skyTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = 4; cv.height = 256;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#030504');
    g.addColorStop(0.32, '#0a110e');
    g.addColorStop(0.5, '#' + horizonC.getHexString());
    g.addColorStop(1, '#' + horizonC.getHexString());
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 256);
    const t = new CanvasTexture(cv);
    t.colorSpace = SRGBColorSpace;
    return t;
  })();
  extraTextures.push(skyTex);

  physics.onHit = (v) => {
    synth.thud(v);
    shake = Math.max(shake, Math.min(0.35, v * 0.03));
    // passives are light, but the car still notices them
    car.vx *= 0.97; car.vz *= 0.97;
  };

  // ---------------------------------------------------------------- loop
  let fpsFrames = 0, fpsTime = 0, warm = 0, slowWin = 0, fastWin = 0;
  let scaleCeil = 1;   // after a level proved too slow, don't climb back to it (no see-sawing)
  const minScale = quality === 'high' ? 0.7 : 0.6;
  const carShadowM = new Matrix4();
  const wheelsTmp: V2[] = [{ x: 0, z: 0 }, { x: 0, z: 0 }];

  function frame(now: number) {
    raf = 0;
    if (disposed || paused || hidden) return;
    raf = requestAnimationFrame(frame);
    const raw = Math.max(0, (now - last) / 1000);
    const dt = Math.min(0.05, raw);
    last = now;
    simulate(dt);
    if (composer) composer.render(dt); else renderer.render(scene, camera);
    if (firstFrame) {
      firstFrame = false;
      opts.onProgress?.(STEPS, STEPS);
      dispatch('portfolio:ready', {});
    }
    // adaptive resolution (after warm-up). Long gaps mean the page is throttled (occluded /
    // background), not slow — those windows are discarded.
    warm += dt;
    if (raw > 0.25) { fpsFrames = 0; fpsTime = 0; return; }
    if (warm > 3) {
      fpsFrames++; fpsTime += raw;
      if (fpsTime > 2) {
        const fps = fpsFrames / fpsTime;
        fpsFrames = 0; fpsTime = 0;
        // only react to sustained slowness (2 windows in a row), and climb back when it's smooth again
        // (it used to drop once on a load hiccup and stay blurry forever)
        if (fps < 45) { slowWin++; fastWin = 0; } else if (fps > 57) { fastWin++; slowWin = 0; } else { slowWin = fastWin = 0; }
        let next = dprScale;
        if (slowWin >= 2 && dprScale > minScale) {
          scaleCeil = Math.max(minScale, dprScale - 0.05);
          next = Math.max(minScale, dprScale - 0.15); slowWin = 0;
        } else if (fastWin >= 3 && dprScale < scaleCeil) { next = Math.min(scaleCeil, dprScale + 0.1); fastWin = 0; }
        if (next !== dprScale) {
          dprScale = next;
          bloomAllowed = dprScale > 0.75;
          if (bloom && !scope) bloom.enabled = bloomAllowed;
          resize();
        }
      }
    }
  }

  function simulate(dt: number) {
    time += dt;
    acc += dt;

    lastDrive = updateDriveInput(dt);
    let n = 0;
    while (acc >= H && n < 5) {
      const imp = car.step(H, lastDrive, L.colliders, L.half);
      if (imp > 3) {
        shake = Math.max(shake, Math.min(0.5, imp * 0.04));
        synth.thud(imp * 0.6);
      }
      physics.setCar(car.px, car.pz, car.x, car.z, car.heading, car.yawRate, lift, H);
      physics.step(H);
      acc -= H;
      n++;
    }
    if (n === 5) acc = 0;
    const alpha = acc / H;

    // antigravity hover
    if (floatT > 0) { floatT -= dt; if (floatT <= 0) liftTarget = 0; }
    lift += (liftTarget - lift) * damp(liftTarget > 0 ? 1.6 : 3, dt);
    car.lift = lift;
    car.sync(alpha, time);
    car.setHeadlights(scope ? 0 : 1);
    physics.sync(alpha, shadows);
    {
      const s = Math.max(0.001, 1 - lift / 4);
      carShadowM.makeScale(2.0 * s, 1, 2.6 * s);
      carShadowM.elements[12] = car.root.position.x;
      carShadowM.elements[13] = 0.025;
      carShadowM.elements[14] = car.root.position.z;
      // rotate with the car
      const c = Math.cos(car.root.rotation.y), sn = Math.sin(car.root.rotation.y);
      const e = carShadowM.elements;
      e[0] = 2.0 * s * c; e[2] = -2.0 * s * sn; e[8] = 2.6 * s * sn; e[10] = 2.6 * s * c;
      shadows.setMatrixAt(0, carShadowM);
      shadows.instanceMatrix.needsUpdate = true;
    }

    updateGame(dt);
    updateAutopilotState(dt);
    updateDocking(dt);
    updateWayfinding(dt);
    updateTargetsVisual(dt);
    if (celebrateT > 0) celebrateT -= dt;

    // skid marks behind the rear wheels
    {
      const h = car.heading, fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
      wheelsTmp[0].x = car.x - fx * 0.56 + rx * 0.5; wheelsTmp[0].z = car.z - fz * 0.56 + rz * 0.5;
      wheelsTmp[1].x = car.x - fx * 0.56 - rx * 0.5; wheelsTmp[1].z = car.z - fz * 0.56 - rz * 0.5;
      skids.emit(car.drifting && lift < 0.1, wheelsTmp, { x: rx, z: rz });
      skids.update(dt);
    }
    pulses.enabled = mode === 'play' || !reducedMotion;
    pulses.update(dt);
    busLog.update(dt);
    carLog.update(dt);
    if (carLog.active) carLog.follow(new Vector3(car.root.position.x, 0, car.root.position.z));
    if (cube) {
      if (mode === 'play' && built.cube && !cube.busy) {
        const d = Math.hypot(car.x - built.cube.pos.x, car.z - built.cube.pos.z);
        if (d < 9) cube.trigger();
      }
      cube.update(dt);
    }
    synth.motor(mode === 'play' ? car.speed : 0, mode === 'play' ? lastDrive.throttle : 0, { forward: car.forward, drift: mode === 'play' && car.drifting && lift < 0.1 });
    updateCamera(dt);
  }

  function startLoop() {
    if (raf || disposed || paused || hidden) return;
    last = performance.now();
    acc = 0;
    raf = requestAnimationFrame(frame);
  }
  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  if (cube) {
    cube.onPhase = (ph) => {
      const pos = built.cube!.pos;
      const text = ph === 'scramble' ? 'cubekit · scramble(12)' : ph === 'solve' ? 'cubekit · solve() → 12 moves' : 'cubekit · solved ✓';
      busLog.active || carLog.say(new Vector3(pos.x, 3.2, pos.z), text, ph === 'solved' ? 1.6 : 1.8, ph === 'solved' ? CSS.gold : CSS.cyan);
    };
  }

  // warm up shaders, then the first frame
  updateCamera(0);
  try { await renderer.compileAsync(scene, camera); } catch { /* optional */ }
  progress();
  startLoop();
  if (hidden || paused) {
    // still render one frame so the UI gets `ready`
    if (composer) composer.render(0); else renderer.render(scene, camera);
    dispatch('portfolio:ready', {});
    firstFrame = false;
  }

  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__traceRoute = {
      renderer, scene, camera, car, physics, layout: L, built, input, boosts, bugs, run, sparks, composer, bloom, synth,
      setView, toggleRace, resetCar, setGame,
      /** Advance the simulation by `sec` at 60 Hz without rAF (testing in throttled/hidden tabs), then render once. */
      advance(sec: number) {
        for (let t = 0; t < sec; t += 1 / 60) simulate(1 / 60);
        if (composer) composer.render(1 / 60); else renderer.render(scene, camera);
      },
      /** CPU+GPU ms per rendered frame (forces a GPU sync). */
      bench(n = 20) {
        const gl = renderer.getContext();
        const px = new Uint8Array(4);
        const t0 = performance.now();
        for (let i = 0; i < n; i++) {
          simulate(1 / 60);
          if (composer) composer.render(1 / 60); else renderer.render(scene, camera);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        }
        return (performance.now() - t0) / n;
      },
      drawCalls() {
        renderer.info.autoReset = false; renderer.info.reset();
        renderer.render(scene, camera);
        const r = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
        renderer.info.autoReset = true;
        return r;
      },
      state: () => ({ mode, paused, hidden, nearId, booting: booting?.p.target.id ?? null, ap: ap?.goal ?? null, visited: [...visited], dprScale, bloom: bloom?.enabled ?? false, scope, view, viewK, race: run.phase, bugsFixed: bugs.fixed, gameOn }),
    };
  }

  // ---------------------------------------------------------------- handle
  const handle: WorldHandle = {
    goto(id: string) {
      if (disposed || !L.byId.has(id)) return;
      enterPlay();
      abortRace();
      startAutopilot(id, true);
    },
    setView(v: View) { if (!disposed) setView(v); },
    toggleRace() { if (!disposed) toggleRace(); },
    setGame(on: boolean) { if (!disposed) setGame(on); },
    pause() {
      paused = true;
      stopLoop();
      input.clear();
      input.enabled = false;
      synth.silenceMotor();
    },
    resume() {
      if (disposed) return;
      paused = false;
      input.enabled = true;
      startLoop();
    },
    setMuted(m: boolean) { synth.setMuted(m); },
    setMode(m: 'attract' | 'play') {
      if (disposed) return;
      if (m === 'play') enterPlay(); else enterAttract();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopLoop();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      input.dispose();
      canvas.removeEventListener('wheel', onWheel);
      synth.dispose();
      if (scope) setScope(false);
      const mats = new Set<Material>();
      const texs = new Set<Texture>();
      scene.traverse((o) => {
        const m = o as Mesh;
        if (m.geometry) m.geometry.dispose();
        const mm = m.material;
        if (mm) (Array.isArray(mm) ? mm : [mm]).forEach((x) => mats.add(x));
        if ((o as InstancedMesh).isInstancedMesh) (o as InstancedMesh).dispose();
      });
      mats.forEach((m) => {
        for (const v of Object.values(m)) if (v instanceof Texture) texs.add(v);
        m.dispose();
      });
      [...texs, ...built.textures, ...extraTextures, envTex].forEach((t) => t.dispose());
      scopeWire.dispose(); scopeBoard.dispose();
      busLog.dispose(); carLog.dispose();
      car.dispose();
      physics.dispose();
      composer?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove(); vignette.remove(); scanlines.remove();
      if (import.meta.env.DEV) delete (window as unknown as Record<string, unknown>).__traceRoute;
    },
  };
  return handle;
};

export default startWorld;
