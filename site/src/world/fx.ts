// Effects: signal pulses (wayfinding + ambient CAN traffic), logic-analyzer skid marks,
// the floating "bus log" line that hex-decodes into a title, and the cubekit cube.

import {
  AdditiveBlending, BoxGeometry, CanvasTexture, Color, DynamicDrawUsage, Group, InstancedMesh, LinearFilter, Matrix4,
  MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Sprite, SpriteMaterial, Vector3,
  type Texture,
} from 'three';
import type { V2 } from './layout';
import { CSS, MONO, PAL } from './palette';

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _y = new Vector3(0, 1, 0);
const _c = new Color();

// ------------------------------------------------------------------------------------------
// Signal pulses
// ------------------------------------------------------------------------------------------
interface PathData { pts: V2[]; cum: number[]; len: number }

function toPath(pts: V2[]): PathData {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return { pts, cum, len: cum[cum.length - 1] };
}

function sample(p: PathData, s: number): { x: number; z: number; a: number } {
  let i = 1;
  while (i < p.cum.length - 1 && p.cum[i] < s) i++;
  const a = p.pts[i - 1], b = p.pts[i];
  const seg = p.cum[i] - p.cum[i - 1] || 1e-6;
  const t = Math.max(0, Math.min(1, (s - p.cum[i - 1]) / seg));
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, a: Math.atan2(b.x - a.x, b.z - a.z) };
}

export class Pulses {
  mesh: InstancedMesh;
  private path: PathData | null = null;
  private lanes: PathData[];
  private t = 0;
  private fade = 0;
  private readonly max = 72;
  enabled = true;

  constructor(tex: Texture, lanes: V2[][]) {
    const geo = new PlaneGeometry(0.36, 1.25);
    geo.rotateX(-Math.PI / 2);
    const mat = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: AdditiveBlending, color: 0xffffff });
    this.mesh = new InstancedMesh(geo, mat, this.max);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    for (let i = 0; i < this.max; i++) this.mesh.setColorAt(i, _c.setRGB(0, 0, 0));
    if (this.mesh.instanceColor) this.mesh.instanceColor.setUsage(DynamicDrawUsage);
    this.lanes = lanes.map((l) => toPath([...l, l[0]]));
  }

  setPath(pts: V2[] | null) {
    this.path = pts && pts.length > 1 ? toPath(pts) : null;
  }

  update(dt: number) {
    this.t += dt;
    this.fade += ((this.path && this.enabled ? 1 : 0) - this.fade) * Math.min(1, dt * 3);
    let n = 0;
    const put = (x: number, z: number, a: number, k: number, scale = 1) => {
      if (n >= this.max) return;
      _q.setFromAxisAngle(_y, a);
      this.mesh.setMatrixAt(n, _m.compose(_p.set(x, 0.06, z), _q, _s.set(scale, 1, scale)));
      const cy = new Color(PAL.cyan);
      this.mesh.setColorAt(n, _c.setRGB(cy.r * k, cy.g * k, cy.b * k));
      n++;
    };
    // ambient CAN traffic on the bus ring (CAN_H clockwise, CAN_L counter-clockwise)
    this.lanes.forEach((lane, li) => {
      const count = 5;
      for (let i = 0; i < count; i++) {
        let s = ((this.t * 9 * (li ? -1 : 1)) + (i * lane.len) / count + li * 7) % lane.len;
        if (s < 0) s += lane.len;
        const q = sample(lane, s);
        // a short burst of three bits
        for (let b = 0; b < 3; b++) {
          const sb = (s - b * 0.75 * (li ? -1 : 1) + lane.len) % lane.len;
          const qb = sample(lane, sb);
          put(qb.x, qb.z, qb.a, 0.55 - b * 0.12, 0.8);
        }
        void q;
      }
    });
    // wayfinding: pulses flow from the car towards the target
    if (this.path && this.fade > 0.01) {
      const p = this.path;
      const spacing = 2.4, speed = 9;
      const off = (this.t * speed) % spacing;
      for (let s = off; s < p.len && n < this.max; s += spacing) {
        const q = sample(p, s);
        const edge = Math.min(1, s / 2.5) * Math.min(1, (p.len - s) / 2);
        put(q.x, q.z, q.a, 2.6 * edge * this.fade, 1.15);
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as MeshBasicMaterial).dispose(); this.mesh.dispose(); }
}

// ------------------------------------------------------------------------------------------
// Logic-analyzer skid marks: square waves left behind the rear wheels while drifting
// ------------------------------------------------------------------------------------------
export class SkidMarks {
  mesh: InstancedMesh;
  private life: Float32Array;
  private len: Float32Array;
  private head = 0;
  private readonly max = 420;
  private wheels = [
    { level: 1, acc: 0, last: null as V2 | null },
    { level: -1, acc: 0.2, last: null as V2 | null },
  ];

  constructor() {
    const geo = new PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: AdditiveBlending });
    this.mesh = new InstancedMesh(geo, mat, this.max);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.life = new Float32Array(this.max);
    this.len = new Float32Array(this.max);
    for (let i = 0; i < this.max; i++) {
      this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, _c.setRGB(0, 0, 0));
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.setUsage(DynamicDrawUsage);
  }

  private seg(a: V2, b: V2) {
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l < 0.02) return;
    const i = this.head;
    this.head = (this.head + 1) % this.max;
    _q.setFromAxisAngle(_y, Math.atan2(b.x - a.x, b.z - a.z));
    this.mesh.setMatrixAt(i, _m.compose(_p.set((a.x + b.x) / 2, 0.035, (a.z + b.z) / 2), _q, _s.set(0.075, 1, l + 0.075)));
    this.life[i] = 1;
    this.len[i] = l;
  }

  /** Called every frame with the rear wheel contact points and the car's lateral axis. */
  emit(drifting: boolean, wheels: V2[], right: V2) {
    const amp = 0.13;
    wheels.forEach((w, k) => {
      const st = this.wheels[k];
      if (!drifting) { st.last = null; return; }
      const q = { x: w.x + right.x * amp * st.level, z: w.z + right.z * amp * st.level };
      if (st.last) {
        const d = Math.hypot(q.x - st.last.x, q.z - st.last.z);
        st.acc += d;
        this.seg(st.last, q);
        if (st.acc > 0.42) {
          st.acc = 0;
          st.level *= -1;
          const q2 = { x: w.x + right.x * amp * st.level, z: w.z + right.z * amp * st.level };
          this.seg(q, q2);
          st.last = q2;
          return;
        }
      }
      st.last = q;
    });
  }

  update(dt: number) {
    let any = false;
    const cy = new Color(PAL.cyan);
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt / 3.2;
      const k = Math.max(0, this.life[i]) * 1.3;
      this.mesh.setColorAt(i, _c.setRGB(cy.r * k, cy.g * k, cy.b * k));
      if (this.life[i] <= 0) this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
      any = true;
    }
    if (any) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as MeshBasicMaterial).dispose(); this.mesh.dispose(); }
}

// ------------------------------------------------------------------------------------------
// Bus log: a floating monospace line that types a CAN frame then decodes it into text
// ------------------------------------------------------------------------------------------
const HEXCH = '0123456789ABCDEF';

export class LogLine {
  sprite: Sprite;
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tex: CanvasTexture;
  private t = -1;
  private dur = 1;
  private hold = 2.2;
  private prefix = '';
  private bytes: string[] = [];
  private chars: string[] = [];
  private plain: string | null = null;
  private color: string = CSS.cyan;
  private readonly W = 1024;
  private readonly H = 128;
  private anchorY = 0;

  constructor() {
    this.cv = document.createElement('canvas');
    this.cv.width = this.W;
    this.cv.height = this.H;
    const ctx = this.cv.getContext('2d');
    if (!ctx) throw new Error('2d canvas unavailable');
    this.ctx = ctx;
    this.tex = new CanvasTexture(this.cv);
    this.tex.colorSpace = SRGBColorSpace;
    this.tex.minFilter = LinearFilter;
    this.tex.generateMipmaps = false;
    const mat = new SpriteMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false, opacity: 0 });
    this.sprite = new Sprite(mat);
    this.sprite.scale.set(10, 1.25, 1);
    this.sprite.renderOrder = 10;
    this.sprite.visible = false;
  }

  /** Show a CAN frame for `text` and decode it over `dur` seconds. */
  decode(pos: Vector3, canId: number, text: string, dur: number, hold = 2.4) {
    const enc = Array.from(text).slice(0, 24);
    this.chars = enc;
    this.bytes = enc.map((ch) => (ch.charCodeAt(0) & 0xff).toString(16).toUpperCase().padStart(2, '0'));
    this.prefix = `can0  ${canId.toString(16).toUpperCase().padStart(3, '0')}  [${enc.length}]  `;
    this.plain = null;
    this.start(pos, dur, hold, CSS.cyan);
  }

  /** Show a plain console line (horn etc.). */
  say(pos: Vector3, text: string, hold = 1.8, color: string = CSS.amber) {
    this.plain = text;
    this.start(pos, 0.001, hold, color);
  }

  private start(pos: Vector3, dur: number, hold: number, color: string) {
    this.t = 0;
    this.dur = dur;
    this.hold = hold;
    this.color = color;
    this.anchorY = pos.y;
    this.sprite.position.copy(pos);
    this.sprite.visible = true;
    this.draw(0);
  }

  get active() { return this.t >= 0; }

  /** World-size multiplier (the driving view is much closer to the board than the top view). */
  setScale(k: number) { this.sprite.scale.set(10 * k, 1.25 * k, 1); }

  follow(pos: Vector3) { this.sprite.position.set(pos.x, this.anchorY, pos.z); }

  update(dt: number) {
    if (this.t < 0) return;
    this.t += dt;
    const total = this.dur + this.hold;
    const mat = this.sprite.material as SpriteMaterial;
    const fadeIn = Math.min(1, this.t / 0.12);
    const fadeOut = Math.min(1, Math.max(0, (total - this.t) / 0.4));
    mat.opacity = fadeIn * fadeOut;
    this.sprite.position.y = this.anchorY + Math.min(1, this.t / 0.3) * 0.25;
    if (this.t <= this.dur + 0.05) this.draw(Math.min(1, this.t / this.dur));
    if (this.t > total) { this.t = -1; this.sprite.visible = false; }
  }

  private draw(k: number) {
    const { ctx, W, H } = this;
    ctx.clearRect(0, 0, W, H);
    ctx.font = `600 34px ${MONO}`;
    ctx.textBaseline = 'middle';
    let body: { s: string; c: string }[];
    if (this.plain !== null) {
      body = [{ s: this.plain, c: this.color }];
    } else {
      const n = this.bytes.length;
      const typeEnd = 0.35;
      const shown = Math.floor(Math.min(1, k / typeEnd) * n + 0.0001);
      body = [{ s: this.prefix, c: CSS.muted }];
      for (let i = 0; i < n; i++) {
        if (i >= shown) break;
        const flipAt = typeEnd + (i / Math.max(1, n)) * 0.55;
        const dk = k - flipAt;
        if (dk < 0) body.push({ s: this.bytes[i] + ' ', c: CSS.cyan });
        else if (dk < 0.07) body.push({ s: HEXCH[Math.floor(Math.random() * 16)] + HEXCH[Math.floor(Math.random() * 16)] + ' ', c: CSS.amber });
        else body.push({ s: this.chars[i], c: CSS.silk });
      }
    }
    const text = body.map((b) => b.s).join('');
    const tw = ctx.measureText(text).width;
    const padX = 26;
    const bw = Math.min(W - 4, tw + padX * 2);
    const x0 = (W - bw) / 2;
    ctx.fillStyle = 'rgba(8,12,10,0.82)';
    roundRect(ctx, x0, 22, bw, H - 44, 12);
    ctx.fill();
    ctx.strokeStyle = this.plain !== null ? this.color : 'rgba(54,226,217,0.7)';
    ctx.lineWidth = 2;
    roundRect(ctx, x0, 22, bw, H - 44, 12);
    ctx.stroke();
    let x = x0 + padX;
    const maxX = x0 + bw - padX;
    for (const b of body) {
      ctx.fillStyle = b.c;
      const w = ctx.measureText(b.s).width;
      if (x + w > maxX + 1) {
        // squeeze long lines
        ctx.save();
        ctx.translate(x, H / 2);
        ctx.scale(Math.max(0.5, (maxX - x) / w), 1);
        ctx.fillText(b.s, 0, 0);
        ctx.restore();
        break;
      }
      ctx.fillText(b.s, x, H / 2 + 1);
      x += w;
    }
    this.tex.needsUpdate = true;
  }

  dispose() { this.tex.dispose(); (this.sprite.material as SpriteMaterial).dispose(); }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ------------------------------------------------------------------------------------------
// cubekit: a small Rubik's cube that scrambles and solves itself when the car is near
// ------------------------------------------------------------------------------------------
interface Cubie { pos: Vector3; quat: Quaternion; stickers: { idx: number; local: Matrix4 }[] }
type Move = { axis: 0 | 1 | 2; layer: -1 | 1; dir: 1 | -1 };

const FACE_COLORS = [0xf2f2ec, 0xffd23f, 0x2f9e5b, 0x2b62c8, 0xff7a1a, 0xd8352a]; // U D F B L R-ish

export class Cube {
  group = new Group();
  private cubies: Cubie[] = [];
  private body: InstancedMesh;
  private stickers: InstancedMesh;
  private queue: Move[] = [];
  private current: Move | null = null;
  private t = 0;
  private moveDur = 0.16;
  private history: Move[] = [];
  private phase: 'idle' | 'scramble' | 'pause' | 'solve' | 'done' = 'idle';
  private cooldown = 0;
  private pauseT = 0;
  private spin = 0;
  private readonly unit: number;
  onPhase: (p: 'scramble' | 'solve' | 'solved') => void = () => {};

  constructor(pos: Vector3, size: number) {
    this.unit = size / 3;
    const u = this.unit;
    const bodyGeo = new BoxGeometry(u * 0.96, u * 0.96, u * 0.96);
    this.body = new InstancedMesh(bodyGeo, new MeshStandardMaterial({ color: 0x0c0d0e, roughness: 0.45 }), 26);
    const sGeo = new PlaneGeometry(u * 0.8, u * 0.8);
    this.stickers = new InstancedMesh(sGeo, new MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, emissive: 0x000000 }), 54);
    this.body.instanceMatrix.setUsage(DynamicDrawUsage);
    this.stickers.instanceMatrix.setUsage(DynamicDrawUsage);
    let si = 0;
    const normals: [Vector3, Quaternion, number][] = [
      [new Vector3(0, 1, 0), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2), 0],
      [new Vector3(0, -1, 0), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2), 1],
      [new Vector3(0, 0, 1), new Quaternion(), 2],
      [new Vector3(0, 0, -1), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI), 3],
      [new Vector3(-1, 0, 0), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2), 4],
      [new Vector3(1, 0, 0), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2), 5],
    ];
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      if (!x && !y && !z) continue;
      const c: Cubie = { pos: new Vector3(x, y, z), quat: new Quaternion(), stickers: [] };
      for (const [n, q, ci] of normals) {
        if (n.x * x + n.y * y + n.z * z !== 1) continue;
        const local = new Matrix4().compose(n.clone().multiplyScalar(u * 0.485), q, new Vector3(1, 1, 1));
        c.stickers.push({ idx: si, local });
        this.stickers.setColorAt(si, new Color(FACE_COLORS[ci]));
        si++;
      }
      this.cubies.push(c);
    }
    this.group.add(this.body, this.stickers);
    this.group.position.set(pos.x, pos.y + size / 2 + 0.02, pos.z);
    this.group.rotation.y = 0.5;
    this.layout();
  }

  private layout(rot?: { move: Move; angle: number }) {
    const u = this.unit;
    const axisV = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
    const cm = new Matrix4(), rm = new Matrix4(), sm = new Matrix4();
    this.cubies.forEach((c, i) => {
      cm.compose(_p.copy(c.pos).multiplyScalar(u), c.quat, _s.set(1, 1, 1));
      if (rot && Math.round(c.pos.getComponent(rot.move.axis)) === rot.move.layer) {
        rm.makeRotationAxis(axisV[rot.move.axis], rot.angle);
        cm.premultiply(rm);
      }
      this.body.setMatrixAt(i, cm);
      for (const st of c.stickers) this.stickers.setMatrixAt(st.idx, sm.multiplyMatrices(cm, st.local));
    });
    this.body.instanceMatrix.needsUpdate = true;
    this.stickers.instanceMatrix.needsUpdate = true;
  }

  private commit(m: Move) {
    const axisV = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)][m.axis];
    const q = new Quaternion().setFromAxisAngle(axisV, (m.dir * Math.PI) / 2);
    for (const c of this.cubies) {
      if (Math.round(c.pos.getComponent(m.axis)) !== m.layer) continue;
      c.pos.applyQuaternion(q);
      c.pos.set(Math.round(c.pos.x), Math.round(c.pos.y), Math.round(c.pos.z));
      c.quat.premultiply(q).normalize();
    }
  }

  get busy() { return this.phase !== 'idle'; }

  trigger() {
    if (this.phase !== 'idle' || this.cooldown > 0) return false;
    this.history = [];
    let last = -1;
    for (let i = 0; i < 12; i++) {
      let axis: 0 | 1 | 2;
      do { axis = Math.floor(Math.random() * 3) as 0 | 1 | 2; } while (axis === last);
      last = axis;
      const m: Move = { axis, layer: Math.random() < 0.5 ? -1 : 1, dir: Math.random() < 0.5 ? -1 : 1 };
      this.queue.push(m);
      this.history.push(m);
    }
    this.phase = 'scramble';
    this.moveDur = 0.11;
    this.onPhase('scramble');
    return true;
  }

  update(dt: number) {
    if (this.cooldown > 0) this.cooldown -= dt;
    this.spin += dt * (this.phase === 'idle' ? 0.25 : 0.6);
    this.group.rotation.y = 0.5 + this.spin;
    if (this.phase === 'pause') {
      this.pauseT -= dt;
      if (this.pauseT <= 0) {
        this.queue = this.history.slice().reverse().map((m) => ({ ...m, dir: (m.dir * -1) as 1 | -1 }));
        this.phase = 'solve';
        this.moveDur = 0.2;
        this.onPhase('solve');
      }
      return;
    }
    if (!this.current && this.queue.length) { this.current = this.queue.shift()!; this.t = 0; }
    if (this.current) {
      this.t += dt;
      const k = Math.min(1, this.t / this.moveDur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.layout({ move: this.current, angle: (this.current.dir * Math.PI * e) / 2 });
      if (k >= 1) {
        this.commit(this.current);
        this.current = null;
        this.layout();
        if (!this.queue.length) {
          if (this.phase === 'scramble') { this.phase = 'pause'; this.pauseT = 0.6; }
          else if (this.phase === 'solve') { this.phase = 'idle'; this.cooldown = 8; this.onPhase('solved'); }
        }
      }
    }
  }

  dispose() {
    this.body.geometry.dispose(); (this.body.material as MeshStandardMaterial).dispose(); this.body.dispose();
    this.stickers.geometry.dispose(); (this.stickers.material as MeshStandardMaterial).dispose(); this.stickers.dispose();
  }
}

/** Blob shadows (car + passives) as one instanced mesh. */
export function makeShadows(tex: Texture, count: number): InstancedMesh {
  const geo = new PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new MeshBasicMaterial({ color: 0x000000, map: tex, transparent: true, depthWrite: false, opacity: 0.72 });
  mat.polygonOffset = true; mat.polygonOffsetFactor = -3; mat.polygonOffsetUnits = -3;
  const im = new InstancedMesh(geo, mat, count);
  im.instanceMatrix.setUsage(DynamicDrawUsage);
  im.frustumCulled = false;
  im.renderOrder = 1;
  for (let i = 0; i < count; i++) im.setMatrixAt(i, _m.makeScale(0, 0, 0));
  return im;
}
