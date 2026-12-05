// Optional game mode on top of the board (off by default; the board itself is unchanged).
// Everything is drawn in the board's own visual language (gold, black mask, LEDs, thin signal light):
//  - BoostPads: mask "windows" in the outer copper trace with chasing LED chevrons. Drive over one along
//    its arrows → speed burst with a light trail.
//  - Bugs: little beetles that wander the board and scatter when the car gets close. Run one over to
//    "fix" it (each fix prints a commit message). Catch all 8.
//  - SignalRun: a time trial through light-curtain gates (gold posts + laser lines) around the outer
//    trace; best lap kept in localStorage.
//  - Sparks / Bursts / Trail: small effects shared by the above (and the R re-seat).
// index.ts wires these into the frame loop, input and UI events. Placement helpers are pure (game.test.ts).

import {
  AdditiveBlending, BoxGeometry, CanvasTexture, Color, CylinderGeometry, DynamicDrawUsage, Group, InstancedMesh, Matrix4,
  MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, SphereGeometry, SRGBColorSpace, Vector3, type Texture,
} from 'three';
import { BEST_RUN_KEY } from '../types';
import { makeShadows } from './fx';
import { MergeBuilder } from './geo';
import { inRect, TW, type Collider, type Layout, type V2 } from './layout';
import { glowify } from './materials';
import { PAL } from './palette';
import { clamp, hashStr, rng, wrapAngle } from './rng';

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _v = new Vector3();
const _y = new Vector3(0, 1, 0);
const _z = new Vector3(0, 0, 1);
const _c = new Color();
const HIDE = new Matrix4().makeScale(0, 0, 0);
const WHITE = new Color(1, 1, 1);
const CYAN = new Color(PAL.cyan), GOLD = new Color(PAL.gold), AMBER = new Color(PAL.amber), RED = new Color(PAL.red);

function canvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('2d canvas unavailable');
  draw(ctx);
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Points along the perimeter road, as fractions of its half-size (so they follow the layout). */
function perimPoint(L: Layout, fx: number, fz: number): V2 {
  return { x: L.perim.rx * fx, z: L.perim.rz * fz };
}

// ------------------------------------------------------------------------------------------
// Placement (pure, no DOM: unit-tested in game.test.ts)
// ------------------------------------------------------------------------------------------
export interface BoostSpot { x: number; z: number; dx: number; dz: number }
export interface Gate { x: number; z: number; dx: number; dz: number }

/** Boost pads on the perimeter straights, arrows following a clockwise lap (as seen on screen). */
export function boostSpots(L: Layout): BoostSpot[] {
  // south edge →west, west edge →north, north edge →east, east edge →south
  const spec: [number, number, number, number][] = [
    [0.48, 1, -1, 0], [-0.74, 1, -1, 0],
    [-1, -0.57, 0, -1],
    [-0.08, -1, 1, 0], [0.44, -1, 1, 0],
    [1, -0.51, 0, 1],
  ];
  return spec.map(([fx, fz, dx, dz]) => ({ ...perimPoint(L, fx, fz), dx, dz }))
    .filter((b) => !L.placements.some((p) => inRect(b, p.pad, 2.2)));   // never on top of a dock pad
}

/** Time-trial course: a clockwise lap of the perimeter, starting and finishing on the CPU's south spoke. */
export function runCourse(L: Layout): { start: { x: number; z: number; heading: number }; gates: Gate[] } {
  const spokeZ = (L.ring.rz + L.perim.rz) / 2 + 1;
  const pts: V2[] = [
    perimPoint(L, -0.56, 1), perimPoint(L, -1, -0.06), perimPoint(L, -0.28, -1), perimPoint(L, 0.68, -1),
    perimPoint(L, 1, 0.57), { x: 0, z: spokeZ },
  ];
  // each gate faces along its road (direction of the nearest trace edge)
  const gates = pts.map((p) => {
    const hit = L.graph.nearestOnEdges(p);
    let dx = 1, dz = 0;
    if (hit) {
      const e = L.graph.edges[hit.edge];
      const a = L.graph.nodes[e.a], b = L.graph.nodes[e.b];
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      dx = (b.x - a.x) / l; dz = (b.z - a.z) / l;
    }
    return { x: p.x, z: p.z, dx, dz };
  });
  return { start: { x: 0, z: spokeZ - 2.5, heading: 0 }, gates };
}

/** Gate posts sit this far either side of the gate centre (outside the 2.2-wide trace). */
export const GATE_HALF = 2.4;

/** Is (x, z) off the board or inside a chip/part (with margin m)? Bugs avoid these. */
export function blockedAt(L: Layout, x: number, z: number, m: number): boolean {
  if (Math.abs(x) > L.half.x - 2.5 || Math.abs(z) > L.half.z - 2.5) return true;
  for (const c of L.colliders) if (inRect({ x, z }, c, m)) return true;
  return false;
}

/** Bug spawn spots: open board, away from chips, dock pads and the car's spawn, spread out. Deterministic. */
export function bugSpots(L: Layout, count: number, R: () => number): V2[] {
  const spots: V2[] = [];
  for (let tries = 0; spots.length < count && tries < 4000; tries++) {
    const p = { x: (R() * 2 - 1) * (L.half.x - 6), z: (R() * 2 - 1) * (L.half.z - 6) };
    if (blockedAt(L, p.x, p.z, 1.6)) continue;
    if (L.placements.some((pl) => inRect(p, pl.pad, 1.5))) continue;
    if (Math.hypot(p.x - L.spawn.x, p.z - L.spawn.z) < 10) continue;
    const minD = tries < 2500 ? 15 : 9;
    if (spots.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < minD)) continue;
    spots.push(p);
  }
  return spots;
}

// ------------------------------------------------------------------------------------------
// Effects: sparks, thin ring bursts, light trail
// ------------------------------------------------------------------------------------------
interface Spark { p: Vector3; v: Vector3; life: number; max: number; color: Color }

/** Short glowing streaks thrown out of a point (bug fixed, gate passed, finish). */
export class Sparks {
  mesh: InstancedMesh;
  private list: Spark[] = [];
  private readonly max = 120;

  constructor() {
    const geo = new BoxGeometry(0.035, 0.035, 0.34);
    const mat = new MeshBasicMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    this.mesh = new InstancedMesh(geo, mat, this.max);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.count = 0;
  }

  emit(x: number, y: number, z: number, n: number, color: Color | number, speed = 6, up = 4) {
    const col = color instanceof Color ? color : new Color(color);
    for (let i = 0; i < n; i++) {
      if (this.list.length >= this.max) this.list.shift();
      const a = Math.random() * Math.PI * 2, s = speed * (0.45 + Math.random() * 0.75);
      const max = 0.35 + Math.random() * 0.35;
      this.list.push({ p: new Vector3(x, y, z), v: new Vector3(Math.cos(a) * s, up * (0.4 + Math.random()), Math.sin(a) * s), life: max, max, color: col });
    }
  }

  update(dt: number) {
    let n = 0;
    this.list = this.list.filter((sp) => (sp.life -= dt) > 0);
    for (const sp of this.list) {
      sp.v.y -= 16 * dt;
      sp.p.addScaledVector(sp.v, dt);
      if (sp.p.y < 0.05) { sp.p.y = 0.05; sp.v.y *= -0.35; sp.v.x *= 0.6; sp.v.z *= 0.6; }
      _v.copy(sp.v).normalize();
      _q.setFromUnitVectors(_z, _v);
      const k = sp.life / sp.max;
      this.mesh.setMatrixAt(n, _m.compose(sp.p, _q, _s.set(1, 1, 0.4 + Math.min(1.6, sp.v.length() * 0.12))));
      this.mesh.setColorAt(n, _c.copy(sp.color).multiplyScalar(3 * k));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

interface Burst { x: number; z: number; t: number; dur: number; size: number; color: Color }

/** A thin expanding ring of light on the ground. */
export class Bursts {
  mesh: InstancedMesh;
  private list: Burst[] = [];
  private readonly max = 12;

  constructor() {
    const tex = canvasTex(256, 256, (ctx) => {
      ctx.strokeStyle = 'rgba(255,255,255,1)';
      ctx.lineWidth = 5;
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(128, 128, 112, 0, Math.PI * 2);
      ctx.stroke();
    });
    const geo = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: AdditiveBlending });
    this.mesh = new InstancedMesh(geo, mat, this.max);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.count = 0;
  }

  add(x: number, z: number, color: number | Color, size = 4, dur = 0.5) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ x, z, t: 0, dur, size, color: color instanceof Color ? color.clone() : new Color(color) });
  }

  update(dt: number) {
    let n = 0;
    this.list = this.list.filter((b) => (b.t += dt) < b.dur);
    for (const b of this.list) {
      const k = b.t / b.dur;
      const s = b.size * (0.2 + 0.8 * (1 - (1 - k) * (1 - k)));
      this.mesh.setMatrixAt(n, _m.compose(_p.set(b.x, 0.08, b.z), _q.identity(), _s.set(s, 1, s)));
      this.mesh.setColorAt(n, _c.copy(b.color).multiplyScalar(1.8 * (1 - k)));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

interface Dash { x: number; z: number; h: number; life: number }

/** Light streaks left on the board behind the rear wheels while boosting. */
export class Trail {
  mesh: InstancedMesh;
  private list: Dash[] = [];
  private readonly max = 90;
  private acc = 0;

  constructor() {
    const tex = canvasTex(16, 64, (ctx) => {
      const g = ctx.createLinearGradient(0, 0, 16, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 16, 64);
    });
    const geo = new PlaneGeometry(0.16, 1).rotateX(-Math.PI / 2);
    const mat = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: AdditiveBlending });
    this.mesh = new InstancedMesh(geo, mat, this.max);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.count = 0;
  }

  /** Call every frame; drops dashes behind the two rear wheels while `on`. */
  update(dt: number, on: boolean, x: number, z: number, h: number) {
    this.acc += dt;
    if (on && this.acc > 0.016) {
      this.acc = 0;
      const fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
      for (const k of [-1, 1]) {
        if (this.list.length >= this.max) this.list.shift();
        this.list.push({ x: x - fx * 0.8 + rx * 0.42 * k, z: z - fz * 0.8 + rz * 0.42 * k, h, life: 0.45 });
      }
    }
    let n = 0;
    this.list = this.list.filter((d) => (d.life -= dt) > 0);
    for (const d of this.list) {
      _q.setFromAxisAngle(_y, d.h);
      const k = d.life / 0.45;
      this.mesh.setMatrixAt(n, _m.compose(_p.set(d.x, 0.07, d.z), _q, _s.set(0.6 + k * 0.6, 1, 0.9)));
      this.mesh.setColorAt(n, _c.copy(CYAN).multiplyScalar(2.2 * k * k));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

// ------------------------------------------------------------------------------------------
// Boost pads: a mask window in the copper with three chasing LED chevrons
// ------------------------------------------------------------------------------------------
export interface BoostPad extends BoostSpot { cool: number; flash: number }

export class BoostPads {
  group = new Group();
  pads: BoostPad[];
  private plates: InstancedMesh;
  private chevrons: InstancedMesh;
  private readonly len = 3.6;
  private readonly wid = TW * 0.84;

  constructor(L: Layout) {
    this.pads = boostSpots(L).map((b) => ({ ...b, cool: 0, flash: 0 }));
    const n = Math.max(1, this.pads.length);

    // plate: solder-mask window with a thin gold rim (two merged boxes)
    const mb = new MergeBuilder();
    const box = new BoxGeometry(1, 1, 1);
    mb.add(box, 0, 0.012, 0, 0xb08a3c, [0, 0, 0], [this.wid + 0.12, 0.024, this.len + 0.12]);
    mb.add(box, 0, 0.02, 0, 0x0b100e, [0, 0, 0], [this.wid, 0.026, this.len]);
    this.plates = new InstancedMesh(mb.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 }), n);

    // chevron bar (one arm); two per chevron, three chevrons per pad, pointing to local +z
    const bar = new BoxGeometry(0.13, 0.035, 0.78);
    const chevMat = glowify(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.0 }), 1.0);
    this.chevrons = new InstancedMesh(bar, chevMat, n * 6);

    const local = new Matrix4(), world = new Matrix4();
    this.pads.forEach((b, i) => {
      _q.setFromAxisAngle(_y, Math.atan2(b.dx, b.dz));   // local +z → arrow direction
      world.compose(_p.set(b.x, 0, b.z), _q, _s.set(1, 1, 1));
      this.plates.setMatrixAt(i, world);
      for (let k = 0; k < 3; k++) {
        const tipZ = (k - 1) * 1.05 + 0.3;
        for (const side of [-1, 1]) {
          // arm from the tip (0, tipZ) back to (±0.5, tipZ - 0.52)
          const ax = side * 0.5, az = -0.52;
          _q.setFromAxisAngle(_y, Math.atan2(ax, az));
          local.compose(_p.set(ax / 2, 0.05, tipZ + az / 2), _q, _s.set(1, 1, Math.hypot(ax, az) / 0.78));
          this.chevrons.setMatrixAt(i * 6 + k * 2 + (side > 0 ? 1 : 0), _m.multiplyMatrices(world, local));
        }
      }
    });
    this.plates.count = this.pads.length;
    this.chevrons.count = this.pads.length * 6;
    box.dispose();
    this.group.add(this.plates, this.chevrons);
  }

  /** The pad the car just drove onto (moving forward along its arrows), or null. */
  check(x: number, z: number, vx: number, vz: number, dt: number): BoostPad | null {
    let hit: BoostPad | null = null;
    for (const b of this.pads) {
      b.cool = Math.max(0, b.cool - dt);
      if (b.cool > 0) continue;
      const rx = x - b.x, rz = z - b.z;
      const along = rx * b.dx + rz * b.dz, across = rx * -b.dz + rz * b.dx;
      if (Math.abs(along) > this.len / 2 + 0.3 || Math.abs(across) > this.wid / 2 + 0.4) continue;
      if (vx * b.dx + vz * b.dz < 2) continue;
      b.cool = 1.2;
      b.flash = 1;
      hit = b;
    }
    return hit;
  }

  update(dt: number, time: number) {
    this.pads.forEach((b, i) => {
      b.flash = Math.max(0, b.flash - dt * 2);
      for (let k = 0; k < 3; k++) {
        // a light runs tail → tip, like a sequential indicator
        const ph = (((time * 1.6 - k * 0.22) % 1) + 1) % 1;
        const lit = Math.max(0, 1 - Math.abs(ph - 0.2) * 3.5);
        const g = 0.25 + lit * 2.6 + b.flash * 3;
        _c.copy(CYAN).multiplyScalar(g);
        this.chevrons.setColorAt(i * 6 + k * 2, _c);
        this.chevrons.setColorAt(i * 6 + k * 2 + 1, _c);
      }
    });
    if (this.chevrons.instanceColor) this.chevrons.instanceColor.needsUpdate = true;
  }
}

// ------------------------------------------------------------------------------------------
// Bugs
// ------------------------------------------------------------------------------------------
export const BUG_FIXES = [
  'fix: off-by-one in the DBC signal decoder',
  'fix: TesterPresent keep-alive race',
  'fix: flaky CAN timeout in CI',
  'fix: lost frame in ISO-TP reassembly',
  'fix: big-endian reply parsed little-endian',
  'fix: log parser leaking file handles',
  'fix: wrong checksum on the last block',
  'fix: test only passed on Fridays',
];

interface Bug { x: number; z: number; h: number; v: number; alive: boolean; dead: number; wanderT: number; turn: number; rest: number; phase: number }

export class Bugs {
  group = new Group();
  mesh: InstancedMesh;
  private shadows: InstancedMesh;
  bugs: Bug[] = [];
  fixed = 0;
  private R: () => number;

  constructor(private L: Layout, blobTex: Texture, count = BUG_FIXES.length) {
    this.R = rng(hashStr('bugs') ^ 0xb06);
    const R = this.R;
    this.bugs = bugSpots(L, count, R).map((p, i) => ({ x: p.x, z: p.z, h: R() * Math.PI * 2, v: 0, alive: true, dead: 0, wanderT: R() * 2, turn: 0, rest: 0, phase: i * 1.7 }));

    // a beetle (+z = forward), vertex coloured; colours > 1 glow (glowify)
    const mb = new MergeBuilder();
    const sphere = new SphereGeometry(0.5, 16, 10);
    const dot = new SphereGeometry(0.5, 8, 6);
    const box = new BoxGeometry(1, 1, 1);
    const cyl = new CylinderGeometry(0.018, 0.018, 1, 5);
    mb.add(sphere, 0, 0.27, -0.06, 0xc0281f, [0, 0, 0], [0.62, 0.36, 0.86]);         // shell
    mb.add(box, 0, 0.445, -0.06, 0x200807, [0, 0, 0], [0.025, 0.012, 0.76]);        // wing seam
    for (const [sx, sz] of [[-0.15, 0.08], [0.15, 0.08], [-0.17, -0.22], [0.17, -0.22]]) {
      mb.add(dot, sx, 0.415, sz, 0x150707, [0, 0, 0], [0.11, 0.035, 0.11]);         // spots
    }
    mb.add(sphere, 0, 0.23, 0.42, 0x141618, [0, 0, 0], [0.38, 0.3, 0.32]);          // head
    for (const sx of [-1, 1]) {
      mb.add(dot, sx * 0.1, 0.28, 0.56, new Color(4, 0.7, 0.4), [0, 0, 0], [0.09, 0.09, 0.09]); // LED eyes
      mb.add(cyl, sx * 0.1, 0.43, 0.68, 0x141618, [1.05, 0, sx * -0.35], [1, 0.38, 1]);           // antennae
      for (const lz of [0.2, -0.05, -0.3]) {
        mb.add(box, sx * 0.39, 0.13, lz, 0x141618, [0, sx * (lz > 0 ? -0.35 : lz < -0.2 ? 0.35 : 0), sx * 0.4], [0.44, 0.045, 0.05]); // legs
      }
    }
    const geo = mb.build();
    sphere.dispose(); dot.dispose(); box.dispose(); cyl.dispose();
    const mat = glowify(new MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.15, envMapIntensity: 1.1 }), 1.0);
    const n = Math.max(1, this.bugs.length);
    this.mesh = new InstancedMesh(geo, mat, n);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    // grounded with a soft contact shadow, like every other part on the board
    this.shadows = makeShadows(blobTex, n);
    this.group.add(this.shadows, this.mesh);
  }

  get total() { return this.bugs.length; }

  private blocked(x: number, z: number, m: number): boolean { return blockedAt(this.L, x, z, m); }

  /**
   * Move the bugs (they scatter from the car), squash the ones the car touches.
   * Returns the indices fixed this step.
   */
  update(dt: number, time: number, car: { x: number; z: number; speed: number; lift: number }, active: boolean): number[] {
    const R = this.R;
    const out: number[] = [];
    this.bugs.forEach((b, i) => {
      if (!b.alive) { b.dead += dt; return; }
      const dx = b.x - car.x, dz = b.z - car.z;
      const d = Math.hypot(dx, dz);
      if (active && d < 1.15 && car.lift < 0.4) {
        b.alive = false; b.dead = 0; this.fixed++;
        out.push(i);
        return;
      }
      let desired = b.h, vT: number;
      const scared = active && d < 8.5;
      if (scared) {
        desired = Math.atan2(dx, dz) + Math.sin(time * 7 + b.phase) * 0.55;
        vT = 4.4 + (car.speed > 6 ? 0.8 : 0);
        b.rest = 0;
      } else if (b.rest > 0) {
        b.rest -= dt; vT = 0;
      } else {
        b.wanderT -= dt;
        if (b.wanderT <= 0) {
          b.wanderT = 0.8 + R() * 2.2;
          b.turn = (R() * 2 - 1) * 1.4;
          if (R() < 0.25) b.rest = 0.6 + R() * 1.4;
        }
        desired = b.h + b.turn * dt * 4;
        vT = 1.1;
      }
      b.v += (vT - b.v) * Math.min(1, dt * 6);
      b.h += clamp(wrapAngle(desired - b.h), -6 * dt, 6 * dt);
      const nx = b.x + Math.sin(b.h) * b.v * dt, nz = b.z + Math.cos(b.h) * b.v * dt;
      if (this.blocked(nx, nz, 0.4)) {
        b.h += (R() < 0.5 ? 1 : -1) * (1.2 + R() * 1.4);
        b.v *= 0.4;
        b.turn = -b.turn;
      } else { b.x = nx; b.z = nz; }
    });
    // visuals
    this.bugs.forEach((b, i) => {
      if (!b.alive) {
        // squashed flat, then gone
        const k = b.dead;
        if (k > 0.6) { this.mesh.setMatrixAt(i, HIDE); this.shadows.setMatrixAt(i, HIDE); return; }
        _q.setFromAxisAngle(_y, b.h);
        const shrink = k > 0.35 ? Math.max(0.001, 1 - (k - 0.35) / 0.25) : 1;
        const wide = 1.25 * (1 + Math.min(0.3, k * 2)) * shrink;
        this.mesh.setMatrixAt(i, _m.compose(_p.set(b.x, 0, b.z), _q, _s.set(wide, 1.25 * Math.max(0.12, 1 - k * 8), wide)));
        this.shadows.setMatrixAt(i, HIDE);
        return;
      }
      const gait = b.v > 0.2 ? Math.sin(time * 26 + b.phase) : 0;
      _q.setFromAxisAngle(_y, b.h + gait * 0.12);
      this.mesh.setMatrixAt(i, _m.compose(_p.set(b.x, Math.abs(gait) * 0.025, b.z), _q, _s.set(1.25, 1.25, 1.25)));
      _q.setFromAxisAngle(_y, b.h);
      this.shadows.setMatrixAt(i, _m.compose(_p.set(b.x, 0.03, b.z), _q, _s.set(1.15, 1, 1.5)));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.shadows.instanceMatrix.needsUpdate = true;
    return out;
  }
}

// ------------------------------------------------------------------------------------------
// Signal run (time trial) through light-curtain gates
// ------------------------------------------------------------------------------------------
export type RunPhase = 'idle' | 'countdown' | 'running';
export type RunEvent =
  | { type: 'count'; n: number }
  | { type: 'go' }
  | { type: 'gate'; gate: number; gates: number; time: number }
  | { type: 'finish'; time: number; best: number | null; isBest: boolean };

const BEAM_Y = [0.06, 0.45, 0.95, 1.45];

export class SignalRun {
  group = new Group();
  phase: RunPhase = 'idle';
  gates: Gate[];
  start: { x: number; z: number; heading: number };
  next = 0;
  time = 0;
  best: number | null;
  /** Small static colliders for the gate posts (index.ts adds them to the car's colliders while game mode is on). */
  postColliders: Collider[] = [];
  private count = 0;
  private flash: number[];
  private posts: InstancedMesh;
  private leds: InstancedMesh;
  private beams: InstancedMesh;

  constructor(L: Layout) {
    ({ start: this.start, gates: this.gates } = runCourse(L));
    this.best = SignalRun.loadBest();
    this.flash = this.gates.map(() => 0);
    const n = this.gates.length;

    // post: black foot, gold pogo-pin pole, dark collar
    const mb = new MergeBuilder();
    const box = new BoxGeometry(1, 1, 1);
    const pole = new CylinderGeometry(0.075, 0.09, 1, 12);
    mb.add(box, 0, 0.07, 0, 0x121416, [0, 0, 0], [0.42, 0.14, 0.42]);
    mb.add(pole, 0, 0.14 + 0.66, 0, PAL.gold, [0, 0, 0], [1, 1.32, 1]);
    mb.add(pole, 0, 1.42, 0, 0x2a2c2e, [0, 0, 0], [1.5, 0.14, 1.5]);
    this.posts = new InstancedMesh(mb.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.85 }), n * 2);
    box.dispose(); pole.dispose();
    const led = new SphereGeometry(0.12, 12, 8);
    this.leds = new InstancedMesh(led, glowify(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 }), 1.0), n * 2);
    // laser lines between the posts (additive, so they bloom)
    const beamGeo = new BoxGeometry(1, 0.028, 0.028);
    this.beams = new InstancedMesh(beamGeo, new MeshBasicMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending }), n * BEAM_Y.length);
    this.beams.renderOrder = 6;

    this.gates.forEach((g, i) => {
      const nx = -g.dz, nz = g.dx;                      // across the road
      _q.setFromAxisAngle(_y, Math.atan2(-nz, nx));     // box x-axis → across
      for (const side of [-1, 1]) {
        const px = g.x + nx * GATE_HALF * side, pz = g.z + nz * GATE_HALF * side;
        const j = i * 2 + (side > 0 ? 1 : 0);
        this.posts.setMatrixAt(j, _m.compose(_p.set(px, 0, pz), _q, _s.set(1, 1, 1)));
        this.leds.setMatrixAt(j, _m.compose(_p.set(px, 1.6, pz), _q, _s.set(1, 1, 1)));
        this.postColliders.push({ x: px, z: pz, w: 0.5, d: 0.5, h: 1.6 });
      }
      BEAM_Y.forEach((y, k) => {
        const thick = y < 0.1 ? 3 : 1;
        this.beams.setMatrixAt(i * BEAM_Y.length + k, _m.compose(_p.set(g.x, y, g.z), _q, _s.set(GATE_HALF * 2, thick, thick)));
      });
    });
    this.group.add(this.posts, this.leds, this.beams);
    this.paint(0);
  }

  get active() { return this.phase !== 'idle'; }
  get locked() { return this.phase === 'countdown'; }
  get target(): V2 | null { return this.phase === 'running' ? this.gates[this.next] : null; }

  private static loadBest(): number | null {
    try { const v = Number(localStorage.getItem(BEST_RUN_KEY)); return v > 0 ? v : null; } catch { return null; }
  }

  begin() {
    this.phase = 'countdown';
    this.count = 3.0;
    this.time = 0;
    this.next = 0;
  }

  abort() { this.phase = 'idle'; }

  /** Colour the posts' LEDs and the laser lines for the current state. */
  private paint(time: number) {
    const racing = this.phase !== 'idle';
    this.gates.forEach((_, i) => {
      const base = i === this.gates.length - 1 ? GOLD : CYAN;
      let beam: number, led: Color, ledK: number;
      if (!racing) { beam = 0.12; led = AMBER; ledK = 0.5 + 0.4 * Math.sin(time * 2 + i); }  // idle course
      else if (i < this.next) { beam = 0; led = GOLD; ledK = 1.2; }                            // passed
      else if (i === this.next) { beam = 1.6 + 0.5 * Math.sin(time * 10); led = base; ledK = 2.6; } // next
      else if (i === this.next + 1) { beam = 0.25; led = base; ledK = 0.9; }
      else { beam = 0.08; led = RED; ledK = 0.8; }
      beam += this.flash[i] * 3;
      for (let j = 0; j < 2; j++) this.leds.setColorAt(i * 2 + j, _c.copy(led).multiplyScalar(1 + ledK));
      BEAM_Y.forEach((y, k) => {
        const kk = y < 0.1 ? 0.55 : 1;
        this.beams.setColorAt(i * BEAM_Y.length + k, _c.copy(this.flash[i] > 0 ? WHITE : base).multiplyScalar(beam * kk));
      });
    });
    if (this.leds.instanceColor) this.leds.instanceColor.needsUpdate = true;
    if (this.beams.instanceColor) this.beams.instanceColor.needsUpdate = true;
  }

  update(dt: number, time: number, x: number, z: number): RunEvent[] {
    const ev: RunEvent[] = [];
    for (let i = 0; i < this.flash.length; i++) this.flash[i] = Math.max(0, this.flash[i] - dt * 2.5);
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.count);
      this.count -= dt;
      const after = Math.ceil(this.count);
      if (after !== before && after > 0) ev.push({ type: 'count', n: after });
      if (this.count <= 0) { this.phase = 'running'; this.time = 0; ev.push({ type: 'go' }); }
    } else if (this.phase === 'running') {
      this.time += dt;
      const g = this.gates[this.next];
      // crossed the gate line between the posts?
      const rx = x - g.x, rz = z - g.z;
      const along = rx * g.dx + rz * g.dz, across = rx * -g.dz + rz * g.dx;
      if (Math.abs(along) < 0.9 && Math.abs(across) < GATE_HALF) {
        this.flash[this.next] = 1;
        this.next++;
        if (this.next >= this.gates.length) {
          const t = this.time;
          const isBest = this.best === null || t < this.best;
          if (isBest) { this.best = t; try { localStorage.setItem(BEST_RUN_KEY, t.toFixed(2)); } catch { /* private mode */ } }
          this.phase = 'idle';
          ev.push({ type: 'finish', time: t, best: this.best, isBest });
        } else ev.push({ type: 'gate', gate: this.next, gates: this.gates.length, time: this.time });
      }
    }
    this.paint(time);
    return ev;
  }
}
