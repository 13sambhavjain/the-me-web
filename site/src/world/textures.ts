// Procedural CanvasTextures: the board (solder mask, pours, under-mask signal traces, silkscreen),
// the silkscreen label atlas for chip tops, and small helper gradients. No image files.

import { CanvasTexture, LinearMipmapLinearFilter, LinearFilter, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import type { WorldData } from '../types';
import type { Layout, Placement, Rect, V2 } from './layout';
import { BUS_LANE, BUS_GAP, TW, TP_R, roundedRect } from './layout';
import { MONO } from './palette';
import { hashStr, rng } from './rng';

const VOID = '#0b100d';
const POUR = '#111914';
const SIG = '#18231c';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2d canvas unavailable');
  return [c, ctx];
}

function finish(tex: CanvasTexture, aniso: number, mips = true): CanvasTexture {
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = aniso;
  tex.generateMipmaps = mips;
  tex.minFilter = mips ? LinearMipmapLinearFilter : LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function segDist(p: V2, a: V2, b: V2): number {
  const dx = b.x - a.x, dz = b.z - a.z;
  const l2 = dx * dx + dz * dz || 1e-9;
  let t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
}

const inflate = (r: Rect, m: number): Rect => ({ x: r.x, z: r.z, w: r.w + 2 * m, d: r.d + 2 * m });

// ------------------------------------------------------------------------------------------
// Board texture
// ------------------------------------------------------------------------------------------
export interface SilkTextOpts { align?: CanvasTextAlign; alpha?: number; weight?: number; rot?: number }
/** Receives the silkscreen layer (white ink) as vector primitives, in board units. `dim` = the faint ink. */
export interface SilkPainter {
  line(ax: number, az: number, bx: number, bz: number, w: number, dim?: boolean): void;
  /** Open polyline with square (mitred) corners. */
  path(pts: [number, number][], w: number, dim?: boolean): void;
  /** Rectangle outline, stroke centred on the edge like canvas strokeRect. */
  rect(r: Rect, w: number, dim?: boolean): void;
  circle(x: number, z: number, r: number, w: number, dim?: boolean): void;
  dot(x: number, z: number, r: number): void;
  text(s: string, x: number, z: number, size: number, opts?: SilkTextOpts): void;
}

export function drawBoardTexture(L: Layout, data: WorldData, quality: 'high' | 'low', aniso: number, silk: SilkPainter): CanvasTexture {
  const hx = L.half.x, hz = L.half.z;
  const maxPx = quality === 'high' ? 4096 : 2048;
  const ppu = Math.min(quality === 'high' ? 36 : 17, maxPx / (2 * hx), maxPx / (2 * hz));
  const [cv, ctx] = canvas(2 * hx * ppu, 2 * hz * ppu);
  const X = (x: number) => (x + hx) * ppu;
  const Y = (z: number) => (z + hz) * ppu;
  const U = (u: number) => u * ppu;
  const R = rng(hashStr('board') ^ L.placements.length);
  const g = L.graph;

  // 1. void + copper pour (under mask) with a soft vignette towards the edges
  ctx.fillStyle = VOID;
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = POUR;
  roundRectPath(ctx, U(1.4), U(1.4), cv.width - U(2.8), cv.height - U(2.8), U(2));
  ctx.fill();
  {
    const grd = ctx.createRadialGradient(cv.width / 2, cv.height / 2, U(10), cv.width / 2, cv.height / 2, U(Math.hypot(hx, hz)));
    grd.addColorStop(0, 'rgba(40,60,50,0.10)');
    grd.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, cv.width, cv.height);
  }
  // matte noise
  {
    const [nc, nctx] = canvas(128, 128);
    const img = nctx.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.floor(R() * 255);
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 10;
    }
    nctx.putImageData(img, 0, 0);
    const pat = ctx.createPattern(nc, 'repeat');
    if (pat) { ctx.fillStyle = pat; ctx.fillRect(0, 0, cv.width, cv.height); }
  }

  // obstacles for the under-mask routing
  const roadSegs: [V2, V2, number][] = g.liveEdges().map((e) => [g.nodes[e.a], g.nodes[e.b],
    e.style === 'bus' ? (BUS_LANE * 2 + BUS_GAP) / 2 : e.style === 'thin' ? 0.3 : TW / 2]);
  const solids: Rect[] = [
    ...L.placements.map((p) => inflate(p.body, 0.6)),
    ...L.placements.map((p) => inflate(p.pad, 0.6)),
    ...L.fillers.map((f) => inflate(f.body, 0.5)),
    ...L.decor.map((d) => inflate(d, 0.35)),
  ];
  const clear = (p: V2, rad: number, ignore?: Rect) => {
    if (Math.abs(p.x) > hx - 2.2 || Math.abs(p.z) > hz - 2.2) return false;
    for (const [a, b, h] of roadSegs) if (segDist(p, a, b) < h + rad + 0.55) return false;
    for (const s of solids) {
      if (s === ignore) continue;
      if (Math.abs(p.x - s.x) < s.w / 2 + rad && Math.abs(p.z - s.z) < s.d / 2 + rad) return false;
    }
    if (p.x < -6 && p.z > L.perim.rz + 1) return false;
    if (p.z < -L.perim.rz - 1) return false;
    return true;
  };

  // 2. under-mask signal bundles (octilinear, rounded joins) ending in tented vias
  const viasTented: V2[] = [];
  const pitch = 0.36, lw = 0.17;
  const bundle = (start: V2, dir: V2, n: number, ignore: Rect) => {
    const half = (n * pitch) / 2;
    const pts: V2[] = [start];
    let p = { ...start };
    let d = { ...dir };
    const legs = [1.6 + R() * 4, 1.5 + R() * 4, 2 + R() * 6];
    const turn = R() < 0.5 ? 1 : -1;
    for (let leg = 0; leg < 3; leg++) {
      const len = legs[leg];
      let ok = 0;
      for (let s = 0.4; s <= len; s += 0.4) {
        const q = { x: p.x + d.x * s, z: p.z + d.z * s };
        if (!clear(q, half + 0.2, ignore)) break;
        ok = s;
      }
      if (ok < 0.8) break;
      p = { x: p.x + d.x * ok, z: p.z + d.z * ok };
      pts.push(p);
      if (ok < len - 0.01) break;
      // rotate 45° (first turn) then 45° again → perpendicular
      const a = Math.atan2(d.z, d.x) + (turn * Math.PI) / 4;
      d = { x: Math.round(Math.cos(a) * 1e6) / 1e6, z: Math.round(Math.sin(a) * 1e6) / 1e6 };
    }
    if (pts.length < 2) return;
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    if (total < 1.6) return;
    const path = () => { ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(X(q.x), Y(q.z)) : ctx.moveTo(X(q.x), Y(q.z)))); };
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    ctx.strokeStyle = VOID;
    ctx.lineWidth = U(n * pitch + 0.35);
    path(); ctx.stroke();
    // concentric strokes → n parallel lines with perfectly parallel rounded bends
    const offs: number[] = [];
    for (let j = 0; j < n; j++) offs.push(Math.abs((j - (n - 1) / 2) * pitch));
    const uniq = [...new Set(offs.map((o) => o.toFixed(3)))].map(Number).sort((a, b) => b - a);
    for (const o of uniq) {
      ctx.strokeStyle = SIG;
      ctx.lineWidth = U(o * 2 + lw);
      path(); ctx.stroke();
      if (o > 0) {
        ctx.strokeStyle = VOID;
        ctx.lineWidth = U(Math.max(0.01, o * 2 - lw));
        path(); ctx.stroke();
      }
    }
    // vias at line ends (staggered)
    const last = pts[pts.length - 1], prev = pts[pts.length - 2];
    const ll = Math.hypot(last.x - prev.x, last.z - prev.z) || 1;
    const ux = (last.x - prev.x) / ll, uz = (last.z - prev.z) / ll;
    for (let j = 0; j < n; j++) {
      const o = (j - (n - 1) / 2) * pitch;
      const st = (j % 2) * 0.55 + 0.25;
      viasTented.push({ x: last.x - uz * o + ux * st, z: last.z + ux * o + uz * st });
    }
  };
  const sideStarts = (r: Rect, ignore: Rect, skip?: string) => {
    const sides: [string, V2, V2, number][] = [
      ['n', { x: r.x, z: r.z - r.d / 2 }, { x: 0, z: -1 }, r.w],
      ['s', { x: r.x, z: r.z + r.d / 2 }, { x: 0, z: 1 }, r.w],
      ['w', { x: r.x - r.w / 2, z: r.z }, { x: -1, z: 0 }, r.d],
      ['e', { x: r.x + r.w / 2, z: r.z }, { x: 1, z: 0 }, r.d],
    ];
    for (const [name, mid, dir, len] of sides) {
      if (name === skip) continue;
      const count = len > 6 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        if (R() < 0.25) continue;
        const n = 3 + Math.floor(R() * 6);
        const along = (R() - 0.5) * Math.max(0, len - n * pitch - 1.2);
        const start = dir.x !== 0 ? { x: mid.x + dir.x * 0.65, z: mid.z + along } : { x: mid.x + along, z: mid.z + dir.z * 0.65 };
        bundle(start, dir, n, ignore);
      }
    }
  };
  L.placements.forEach((p, i) => {
    if (p.style === 'testpoint' || p.style === 'connector') return;
    sideStarts(p.body, solids[i], p.side);
  });
  L.fillers.forEach((f, i) => sideStarts(f.body, solids[L.placements.length * 2 + i]));
  // extra free-floating bundles between things
  for (let i = 0; i < 40; i++) {
    const p = { x: (R() * 2 - 1) * (hx - 4), z: (R() * 2 - 1) * (hz - 4) };
    if (!clear(p, 1.4)) continue;
    const dirs = [{ x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 }];
    bundle(p, dirs[Math.floor(R() * 4)], 2 + Math.floor(R() * 5), { x: 1e9, z: 1e9, w: 0, d: 0 });
  }
  for (const v of viasTented) {
    ctx.fillStyle = '#26332b';
    circle(ctx, X(v.x), Y(v.z), U(0.24)); ctx.fill();
    ctx.fillStyle = '#070a08';
    circle(ctx, X(v.x), Y(v.z), U(0.1)); ctx.fill();
  }

  // 3. isolation clearances around exposed copper (roads, pads, vias, holes)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = VOID;
  for (const e of g.liveEdges()) {
    if (e.style === 'bus') continue;
    const a = g.nodes[e.a], b = g.nodes[e.b];
    ctx.lineWidth = U((e.style === 'thin' ? 0.45 : TW) + 0.9);
    ctx.beginPath(); ctx.moveTo(X(a.x), Y(a.z)); ctx.lineTo(X(b.x), Y(b.z)); ctx.stroke();
  }
  {
    const off = (BUS_LANE + BUS_GAP) / 2;
    for (const s of [-1, 1]) {
      const pts = roundedRect(L.ring.rx + s * off, L.ring.rz + s * off, L.ring.r + s * off, 10);
      ctx.lineWidth = U(BUS_LANE + 0.8);
      ctx.beginPath();
      pts.forEach((q, i) => (i ? ctx.lineTo(X(q.x), Y(q.z)) : ctx.moveTo(X(q.x), Y(q.z))));
      ctx.closePath(); ctx.stroke();
    }
  }
  ctx.fillStyle = VOID;
  for (const p of L.placements) {
    if (p.style === 'testpoint') { circle(ctx, X(p.pad.x), Y(p.pad.z), U(TP_R + 0.45)); ctx.fill(); continue; }
    const r = inflate(p.pad, 0.45);
    roundRectPath(ctx, X(r.x - r.w / 2), Y(r.z - r.d / 2), U(r.w), U(r.d), U(0.5)); ctx.fill();
  }
  for (const v of L.vias) { circle(ctx, X(v.x), Y(v.z), U(0.75)); ctx.fill(); }
  for (const m of L.mountHoles) { circle(ctx, X(m.x), Y(m.z), U(2.3)); ctx.fill(); }
  for (const f of L.fiducials) { circle(ctx, X(f.x), Y(f.z), U(1.1)); ctx.fill(); }

  // 4. contact shadows (baked AO) around raised parts
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.85)';
  const ao = (r: Rect, blur: number, grow: number) => {
    ctx.shadowBlur = U(blur);
    ctx.fillStyle = '#050706';
    ctx.fillRect(X(r.x - r.w / 2 - grow), Y(r.z - r.d / 2 - grow), U(r.w + grow * 2), U(r.d + grow * 2));
  };
  for (const p of L.placements) if (p.style !== 'testpoint') ao(p.body, p.height > 1 ? 1.4 : 0.9, p.style === 'module' ? -0.2 : 0.05);
  for (const f of L.fillers) ao(f.body, 0.7, 0);
  for (const d of L.decor) ao(d, d.h > 1 ? 1.0 : 0.35, d.kind === 'ecap' ? -0.15 : -0.05);
  ctx.restore();

  // 5. drilled holes
  ctx.fillStyle = '#030404';
  for (const m of L.mountHoles) { circle(ctx, X(m.x), Y(m.z), U(1.05)); ctx.fill(); }
  for (const v of L.vias) { circle(ctx, X(v.x), Y(v.z), U(0.17)); ctx.fill(); }

  // 6. silkscreen: drawn through `silk` as vector lines + atlas text (see silk.ts), so it stays sharp at
  //    any zoom / pixel ratio instead of being baked into this ~35 px-per-unit texture.
  const text = (s: string, x: number, z: number, size: number, opts: SilkTextOpts = {}) => silk.text(s, x, z, size, opts);
  const rectStroke = (r: Rect, lwU: number) => silk.rect(r, lwU, false);
  // board outline + ruler
  silk.rect({ x: 0, z: 0, w: 2 * hx - 1.4, d: 2 * hz - 1.4 }, 0.08, true);
  for (let x = Math.ceil(-hx + 2); x <= hx - 2; x++) {
    const big = x % 10 === 0, mid = x % 5 === 0;
    const len = big ? 0.9 : mid ? 0.6 : 0.3;
    silk.line(x, -hz + 0.7, x, -hz + 0.7 + len, 0.08, true);
    silk.line(x, hz - 0.7, x, hz - 0.7 - len, 0.08, true);
  }
  for (let z = Math.ceil(-hz + 2); z <= hz - 2; z++) {
    const big = z % 10 === 0, mid = z % 5 === 0;
    const len = big ? 0.9 : mid ? 0.6 : 0.3;
    silk.line(-hx + 0.7, z, -hx + 0.7 + len, z, 0.08, true);
    silk.line(hx - 0.7, z, hx - 0.7 - len, z, 0.08, true);
  }

  for (const p of L.placements) {
    if (p.style === 'testpoint') {
      silk.circle(p.pad.x, p.pad.z, TP_R + 0.3, 0.1);
      text(p.ref, p.pad.x + TP_R + 0.55, p.pad.z - TP_R - 0.1, 0.55, { weight: 600 });
      continue;
    }
    const m = p.style === 'cpu' ? 1.0 : p.style === 'module' ? 0.25 : 0.4;
    const o = inflate(p.body, m);
    rectStroke(o, 0.12);
    // pin-1 marker
    silk.dot(o.x - o.w / 2 - 0.45, o.z - o.d / 2 - 0.45, 0.22);
    // reference designator outside the outline, away from the pad
    const refZ = p.side === 'n' ? o.z + o.d / 2 + 0.55 : o.z - o.d / 2 - 0.55;
    text(`${p.ref}`, o.x - o.w / 2 + 0.1, refZ, 0.62, { weight: 700 });
    if (p.part) text(p.part, o.x + o.w / 2 - 0.1, refZ, 0.46, { align: 'right', alpha: 0.5 });
    // parking bay: corner brackets around the pad
    const b = inflate(p.pad, 0.35);
    const c = 0.7;
    const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
    silk.path([[x0, z0 + c], [x0, z0], [x0 + c, z0]], 0.12);
    silk.path([[x1 - c, z0], [x1, z0], [x1, z0 + c]], 0.12);
    silk.path([[x1, z1 - c], [x1, z1], [x1 - c, z1]], 0.12);
    silk.path([[x0 + c, z1], [x0, z1], [x0, z1 - c]], 0.12);
  }
  for (const f of L.fillers) {
    const o = inflate(f.body, 0.35);
    rectStroke(o, 0.1);
    text(f.ref, o.x - o.w / 2, o.z - o.d / 2 - 0.5, 0.5, { weight: 700, alpha: 0.7 });
  }
  let rc = 1, cc = 1;
  for (const d of L.decor) {
    if (d.kind === 'ecap') {
      silk.circle(d.x, d.z, 0.95, 0.09);
      text('+', d.x - 1.35, d.z - 0.9, 0.55, { weight: 700, align: 'center' });
      text(`C${100 + cc++}`, d.x + 1.1, d.z + 0.9, 0.42, { alpha: 0.65 });
    } else if (d.kind === 'smd-r' || d.kind === 'smd-c') {
      if (R() < 0.45) text(d.kind === 'smd-r' ? `R${rc++}` : `C${cc++}`, d.x + d.w / 2 + 0.2, d.z, 0.36, { alpha: 0.55 });
    } else {
      rectStroke(inflate(d, 0.22), 0.07);
      text(d.kind === 'xtal' ? 'Y1' : d.kind === 'ind' ? `L${rc++}` : d.kind === 'reg' ? `Q${rc++}` : `U${40 + rc++}`, d.x - d.w / 2, d.z - d.d / 2 - 0.45, 0.4, { alpha: 0.65 });
    }
  }
  // mounting holes + fiducials
  L.mountHoles.forEach((m, i) => {
    silk.circle(m.x, m.z, 2.55, 0.1);
    text(`H${i + 1}`, m.x + (m.x < 0 ? 2.9 : -2.9), m.z + (m.z < 0 ? 2.4 : -2.4), 0.5, { align: m.x < 0 ? 'left' : 'right', alpha: 0.6 });
  });
  // net labels on the bus ring
  {
    const off = (BUS_LANE + BUS_GAP) / 2 + BUS_LANE / 2 + 0.75;
    const rz = L.ring.rz, rx = L.ring.rx;
    text('CAN_H ›››', -12, rz + off, 0.55, { align: 'center', alpha: 0.7, weight: 600 });
    text('‹‹‹ CAN_L', -12, rz - off, 0.55, { align: 'center', alpha: 0.7, weight: 600 });
    text('CAN_H', rx + off, 0, 0.5, { align: 'center', alpha: 0.6, rot: Math.PI / 2 });
    text('CAN_L', -rx - off, 0, 0.5, { align: 'center', alpha: 0.6, rot: -Math.PI / 2 });
    text('120 Ω TERM', rx - off - 0.2, -9.5, 0.42, { align: 'right', alpha: 0.45 });
    const pz = L.perim.rz + TW / 2 + 0.7;
    text('VBUS · 5V0', 22, pz, 0.5, { align: 'center', alpha: 0.55 });
    text('GND', -L.perim.rx - TW / 2 - 0.7, -14, 0.5, { align: 'center', alpha: 0.55, rot: -Math.PI / 2 });
    text('3V3', L.perim.rx + TW / 2 + 0.7, -22, 0.5, { align: 'center', alpha: 0.55, rot: Math.PI / 2 });
  }
  // owner (north margin) — flat silkscreen print, no 3D letters
  {
    const z = -L.perim.rz - TW / 2 - 2.9;
    const x = -hx + 7.2;
    text(data.owner.name.toUpperCase(), x, z - 0.4, 1.35, { weight: 700, alpha: 0.9 });
    text(data.owner.headline, x, z + 1.15, 0.62, { alpha: 0.6 });
    text('FAB NOTES: 4 LAYERS · 1.6 MM FR-4 · ENIG · BLACK MASK / WHITE SILK', hx - 6.5, z + 1.15, 0.5, { align: 'right', alpha: 0.45 });
  }
  // credits (south-west corner)
  {
    const x = -hx + 7.2;
    const z = L.perim.rz + TW / 2 + 2.3;
    silk.rect({ x: x - 0.8 + 20.5, z: z - 1.2 + 2.35, w: 41, d: 4.7 }, 0.1, true);
    text('SJ-01 · REV 2026.12', x, z, 0.95, { weight: 700, alpha: 0.9 });
    text('Designed & assembled in India', x, z + 1.3, 0.66, { alpha: 0.75 });
    text('0 cookies · 0 trackers · 0 model files', x, z + 2.45, 0.5, { alpha: 0.5 });
  }

  const tex = new CanvasTexture(cv);
  return finish(tex, aniso);
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ------------------------------------------------------------------------------------------
// Label atlas (chip-top silkscreen / laser marking). White on transparent; tinted by material.
// ------------------------------------------------------------------------------------------
export interface Cell { u0: number; v0: number; u1: number; v1: number }
export interface LabelReq { w: number; d: number; draw: (ctx: CanvasRenderingContext2D, W: number, H: number, ppu: number) => void }

export function buildAtlas(reqs: LabelReq[], quality: 'high' | 'low', aniso: number): { texture: CanvasTexture; cells: Cell[] } {
  // big enough that chip markings and silkscreen text are drawn at roughly screen resolution even on
  // 2x displays (they used to be magnified 1.5-3x and looked soft)
  const size = quality === 'high' ? 4096 : 2048;
  let ppu = quality === 'high' ? 128 : 64;
  let rects: { x: number; y: number; w: number; h: number }[] = [];
  for (let attempt = 0; attempt < 12; attempt++) {
    rects = [];
    let cx = 0, cy = 0, rowH = 0, ok = true;
    for (const r of reqs) {
      const w = Math.ceil(r.w * ppu) + 4, h = Math.ceil(r.d * ppu) + 4;
      if (cx + w > size) { cx = 0; cy += rowH; rowH = 0; }
      if (w > size || cy + h > size) { ok = false; break; }
      rects.push({ x: cx + 2, y: cy + 2, w: w - 4, h: h - 4 });
      cx += w; rowH = Math.max(rowH, h);
    }
    if (ok) break;
    ppu *= 0.85;
  }
  const [cv, ctx] = canvas(size, size);
  const cells: Cell[] = [];
  reqs.forEach((r, i) => {
    const q = rects[i];
    if (!q) { cells.push({ u0: 0, v0: 0, u1: 0, v1: 0 }); return; }
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.beginPath(); ctx.rect(0, 0, q.w, q.h); ctx.clip();
    r.draw(ctx, q.w, q.h, ppu);
    ctx.restore();
    cells.push({ u0: q.x / size, u1: (q.x + q.w) / size, v1: 1 - q.y / size, v0: 1 - (q.y + q.h) / size });
  });
  const tex = new CanvasTexture(cv);
  return { texture: finish(tex, aniso), cells };
}

/** Fit text into a width (in px) by shrinking the font. Returns the font px used. */
export function fitText(ctx: CanvasRenderingContext2D, s: string, maxW: number, px: number, weight = 600): number {
  let size = px;
  for (let i = 0; i < 20; i++) {
    ctx.font = `${weight} ${size}px ${MONO}`;
    if (ctx.measureText(s).width <= maxW) break;
    size *= 0.92;
  }
  return size;
}

/** Standard chip-top marking: optional small top line, big main line, optional bottom line. */
export function drawMarking(p: Placement, owner: WorldData['owner']) {
  return (ctx: CanvasRenderingContext2D, W: number, H: number, ppu: number) => {
    const t = p.target;
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const pad = 0.35 * ppu;
    const line = (s: string, y: number, px: number, alpha: number, weight = 600, align: CanvasTextAlign = 'center', x = W / 2) => {
      const size = fitText(ctx, s, W - pad * 2, px, weight);
      ctx.globalAlpha = alpha;
      ctx.textAlign = align;
      ctx.fillText(s, x, y);
      ctx.globalAlpha = 1;
      return size;
    };
    switch (p.style) {
      case 'cpu': {
        // pin-1 dimple + logo ring
        ctx.globalAlpha = 0.55;
        ctx.beginPath(); ctx.arc(0.7 * ppu, 0.7 * ppu, 0.28 * ppu, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
        line(owner.name.toUpperCase(), H * 0.2, 0.62 * ppu, 0.55, 600);
        line(p.part, H * 0.42, 1.75 * ppu, 1, 700);
        line(t.label.toUpperCase(), H * 0.63, 0.7 * ppu, 0.9, 600);
        line('TRACE ROUTE · REV 2026.12', H * 0.8, 0.42 * ppu, 0.45, 500);
        break;
      }
      case 'rom': {
        line(p.part, H * 0.24, 0.45 * ppu, 0.55, 500);
        line(t.label, H * 0.56, 0.9 * ppu, 1, 700);
        line('DUMP ROM → PDF', H * 0.83, 0.36 * ppu, 0.5, 500);
        ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.arc(0.4 * ppu, H - 0.4 * ppu, 0.16 * ppu, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
        break;
      }
      case 'ecu': {
        line(t.label, H * 0.42, 0.78 * ppu, 1, 700);
        line(`${p.ref} · ${p.part} · CAN 500k`, H * 0.78, 0.36 * ppu, 0.55, 500);
        break;
      }
      case 'module': {
        const top = t.featured ? 'FEATURED · ' + p.part : p.part;
        line(top, H * 0.22, 0.4 * ppu, t.featured ? 0.8 : 0.5, 600);
        line(t.label, H * 0.52, (t.featured ? 1.0 : 0.85) * ppu, 1, 700);
        line(p.ref, H * 0.82, 0.38 * ppu, 0.5, 500);
        break;
      }
      case 'eeprom':
      case 'passives': {
        line(t.label.toUpperCase(), H * 0.4, 0.78 * ppu, 1, 700);
        line(`${p.ref} · ${p.part}`, H * 0.78, 0.4 * ppu, 0.55, 500);
        break;
      }
      case 'connector': {
        line('I/O', H * 0.25, 0.55 * ppu, 0.55, 600);
        line(t.label.toUpperCase(), H * 0.58, 0.7 * ppu, 1, 700);
        line(p.ref, H * 0.85, 0.36 * ppu, 0.5, 500);
        break;
      }
      default:
        line(t.label, H / 2, 0.6 * ppu, 1, 600);
    }
  };
}

// ------------------------------------------------------------------------------------------
// Small helper textures
// ------------------------------------------------------------------------------------------
export function radialTexture(inner: string, outer: string, size = 128, falloff = 0.5): Texture {
  const [cv, ctx] = canvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(falloff, inner.replace(/[\d.]+\)$/, (m) => `${parseFloat(m) * 0.45})`));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Soft rectangle (for the board's shadow on the bench). */
export function softRectTexture(size = 256, inset = 0.18): Texture {
  const [cv, ctx] = canvas(size, size);
  // shadowBlur (not ctx.filter) for Safari support: draw the rect off-canvas, keep only its shadow
  ctx.shadowColor = '#000';
  ctx.shadowBlur = size * inset * 0.7;
  ctx.shadowOffsetX = size * 4;
  ctx.fillStyle = '#000';
  ctx.fillRect(size * inset - size * 4, size * inset, size * (1 - inset * 2), size * (1 - inset * 2));
  const t = new CanvasTexture(cv);
  return t;
}

/** ESD-mat grid for the bench under the board. */
export function benchTexture(): Texture {
  const [cv, ctx] = canvas(256, 256);
  ctx.fillStyle = '#0d1210';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(120,160,140,0.07)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(120,160,140,0.035)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * 64, 0); ctx.lineTo(i * 64, 256); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * 64); ctx.lineTo(256, i * 64); ctx.stroke();
  }
  const t = new CanvasTexture(cv);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
