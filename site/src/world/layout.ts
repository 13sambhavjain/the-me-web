// Procedural board layout, generated from data.targets (only `kind` is interpreted —
// ids/labels come from the pipeline, so projects can be added/removed freely).
// Pure data: no three.js here.
//
// Coordinate system: x → east (screen right), z → south (towards the camera), y up.
// Car heading θ: forward = (sin θ, cos θ) in (x, z). θ = 0 faces south, θ = π faces north.

import type { Target } from '../types';
import { Graph, type V2 } from './graph';
import { hashStr, rng } from './rng';

export type { V2 };
export interface Rect { x: number; z: number; w: number; d: number } // centre + full size (w along x, d along z)
export type Side = 'n' | 's' | 'e' | 'w';
export type Style = 'cpu' | 'rom' | 'ecu' | 'module' | 'eeprom' | 'connector' | 'passives' | 'testpoint';

export interface Placement {
  target: Target;
  style: Style;
  body: Rect;
  height: number;
  /** Side of the body the dock pad is on. */
  side: Side;
  pad: Rect;
  /** Car heading when parked nose-in on the pad. */
  parkHeading: number;
  ref: string;
  part: string;
  /** Graph node at the pad centre. */
  node: number;
  featured: boolean;
  /** Unit vector from body towards its pad. */
  out: V2;
}

export interface Collider extends Rect { h: number }

export type DecorKind = 'smd-r' | 'smd-c' | 'ecap' | 'xtal' | 'ic' | 'ind' | 'reg';
export interface DecorItem { kind: DecorKind; x: number; z: number; rot: 0 | 1; w: number; d: number; h: number }

export type PassiveKind = 'ecap' | 'res' | 'dip' | 'boxcap' | 'xtal';
export interface PassiveSpawn { kind: PassiveKind; x: number; z: number; rot: number; y?: number }

export interface FillerChip { body: Rect; ref: string; part: string; height: number }

export interface Layout {
  half: V2;
  ring: { rx: number; rz: number; r: number; lane: number; gap: number };
  perim: { rx: number; rz: number; r: number };
  graph: Graph;
  placements: Placement[];
  byId: Map<string, Placement>;
  fillers: FillerChip[];
  decor: DecorItem[];
  passives: PassiveSpawn[];
  colliders: Collider[];
  spawn: { x: number; z: number; heading: number };
  mountHoles: V2[];
  fiducials: V2[];
  /** Exposed gold vias beside the traces (rendered as rings + drilled holes in the board texture). */
  vias: V2[];
  /** Under-mask "keep clear" rects (bodies + pads), used by the board texture for AO etc. */
  bowling: V2;
}

export const TW = 2.2;          // trace road width
export const BUS_LANE = 1.15;   // each CAN lane
export const BUS_GAP = 0.5;
export const BUS_W = BUS_LANE * 2 + BUS_GAP;
export const PAD_D = 3.0;       // pad depth (perpendicular to road)
export const PAD_W = 3.2;       // pad width (along road)
const GAP = 0.5;                // pad → body gap
export const TP_R = 0.85;

const RX = 24, RZ = 15, RR = 6;     // bus ring (centre line)
const PX = 50, PZ = 35, PR = 8;     // perimeter road

export function headingOf(dx: number, dz: number): number { return Math.atan2(dx, dz); }

/** The pipeline may send reference designators ("U2", "J1") as `part`; use those as refs. */
const isRef = (s?: string) => !!s && /^(U|J|RN|TP|M|Q|L)\d{1,3}$/.test(s);
const refOr = (t: Target, fallback: string) => (isRef(t.part) ? t.part! : fallback);
const partOr = (t: Target, fallback: string) => (t.part && !isRef(t.part) ? t.part : fallback);

export function roundedRect(rx: number, rz: number, r: number, seg = 6): V2[] {
  const pts: V2[] = [];
  const corners: [number, number, number][] = [
    [rx - r, -rz + r, -Math.PI / 2],
    [rx - r, rz - r, 0],
    [-rx + r, rz - r, Math.PI / 2],
    [-rx + r, -rz + r, Math.PI],
  ];
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (Math.PI / 2) * (i / seg);
      pts.push({ x: cx + r * Math.cos(a), z: cz + r * Math.sin(a) });
    }
  }
  return pts;
}

export function rectsOverlap(a: Rect, b: Rect, margin = 0): boolean {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w + margin * 2 && Math.abs(a.z - b.z) * 2 < a.d + b.d + margin * 2;
}

export function inRect(p: V2, r: Rect, margin = 0): boolean {
  return Math.abs(p.x - r.x) <= r.w / 2 + margin && Math.abs(p.z - r.z) <= r.d / 2 + margin;
}

function segDist(p: V2, a: V2, b: V2): number {
  const dx = b.x - a.x, dz = b.z - a.z;
  const l2 = dx * dx + dz * dz || 1e-9;
  let t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
}

function sideOf(out: V2): Side {
  // `out` points from body to pad → pad lies on that side of the body
  if (Math.abs(out.x) > Math.abs(out.z)) return out.x > 0 ? 'e' : 'w';
  return out.z > 0 ? 's' : 'n';
}

interface SlotGeom { body: Rect; pad: Rect; padC: V2; out: V2; heading: number }

/**
 * Place a body beside a road. `foot` is on the road centre line, `dir` points from the road to the body.
 * W = size along the road, D = size perpendicular to it.
 */
function besideRoad(foot: V2, dir: V2, roadHalf: number, W: number, D: number): SlotGeom {
  const horiz = Math.abs(dir.x) > 0.5;
  const padC = { x: foot.x + dir.x * (roadHalf + PAD_D / 2), z: foot.z + dir.z * (roadHalf + PAD_D / 2) };
  const bc = { x: foot.x + dir.x * (roadHalf + PAD_D + GAP + D / 2), z: foot.z + dir.z * (roadHalf + PAD_D + GAP + D / 2) };
  const body: Rect = horiz ? { x: bc.x, z: bc.z, w: D, d: W } : { x: bc.x, z: bc.z, w: W, d: D };
  const pad: Rect = horiz ? { x: padC.x, z: padC.z, w: PAD_D, d: PAD_W } : { x: padC.x, z: padC.z, w: PAD_W, d: PAD_D };
  return { body, pad, padC, out: { x: -dir.x, z: -dir.z }, heading: headingOf(dir.x, dir.z) };
}

interface Slot { foot: V2; dir: V2; roadHalf: number; maxW: number; road: 'bus' | 'trace' }

export function buildLayout(targets: Target[]): Layout {
  const g = new Graph();
  const placements: Placement[] = [];
  const occupied: Rect[] = [];
  const R = rng(hashStr(targets.map((t) => t.id).join('|')) ^ 0x5eed);

  // ---- roads ----
  g.addPolyline(roundedRect(RX, RZ, RR), 'bus', true);
  g.addPolyline(roundedRect(PX, PZ, PR), 'trace', true);
  const ringAt = (p: V2) => g.splitAt(p, ['bus']);
  const perimAt = (p: V2) => g.splitAt(p, ['trace']);
  const rS = ringAt({ x: 0, z: RZ }), rN = ringAt({ x: 0, z: -RZ });
  const rW = ringAt({ x: -RX, z: 0 }), rE = ringAt({ x: RX, z: 0 });
  const pS = perimAt({ x: 0, z: PZ }), pW = perimAt({ x: -PX, z: 0 }), pE = perimAt({ x: PX, z: 0 });
  // connectors ring → perimeter (W, E, S); the north side is reached around the corners
  g.addEdge(rW, pW, 'trace');
  g.addEdge(rE, pE, 'trace');
  g.addEdge(rS, pS, 'trace');
  // CPU spokes (N, W, E dead-end into the CPU pin field; S comes from its pad)
  const cpuHalf = 4;
  const spokeN = g.addNode({ x: 0, z: -cpuHalf - 1.0 });
  const spokeW = g.addNode({ x: -cpuHalf - 1.0, z: 0 });
  const spokeE = g.addNode({ x: cpuHalf + 1.0, z: 0 });
  g.addEdge(spokeN, rN, 'trace');
  g.addEdge(spokeW, rW, 'trace');
  g.addEdge(spokeE, rE, 'trace');

  const byKind = (k: string) => targets.filter((t) => t.kind === k);
  const used = new Set<Target>();
  const take = (k: string) => { const t = byKind(k).find((x) => !used.has(x)); if (t) used.add(t); return t; };

  const addPlacement = (t: Target, style: Style, geom: SlotGeom, footNode: number, height: number, ref: string, part: string, stubStyle: 'stub' | 'thin' = 'stub') => {
    const node = g.addNode(geom.padC);
    if (footNode >= 0) g.addEdge(footNode, node, stubStyle);
    const p: Placement = {
      target: t, style, body: geom.body, height, side: sideOf(geom.out), pad: geom.pad,
      parkHeading: geom.heading, ref, part, node, featured: !!t.featured, out: geom.out,
    };
    placements.push(p);
    occupied.push(geom.body, geom.pad);
    return p;
  };

  // ---- CPU (about) at the centre, pad on its south side ----
  const about = take('about');
  let spawn = { x: 0, z: 7, heading: 0 };
  {
    const padC = { x: 0, z: cpuHalf + 0.6 + 0.3 + PAD_D / 2 };
    const geom: SlotGeom = {
      body: { x: 0, z: 0, w: cpuHalf * 2, d: cpuHalf * 2 },
      pad: { x: padC.x, z: padC.z, w: PAD_W, d: PAD_D },
      padC, out: { x: 0, z: 1 }, heading: Math.PI,
    };
    if (about) {
      const p = addPlacement(about, 'cpu', geom, -1, 0.75, refOr(about, 'U1'), partOr(about, 'SJ-01'));
      g.addEdge(p.node, rS, 'trace');
      spawn = { x: padC.x, z: padC.z, heading: 0 };
    } else {
      const n = g.addNode(padC);
      g.addEdge(n, rS, 'trace');
      occupied.push(geom.body);
    }
  }

  // ---- singletons on the spokes inside the ring ----
  const spokeSlot = (x: number, north: boolean, W: number, D: number) => {
    const foot = { x, z: 0 };
    return { geom: besideRoad(foot, { x: 0, z: north ? -1 : 1 }, TW / 2, W, D), foot };
  };
  const resume = take('resume');
  if (resume) {
    const { geom, foot } = spokeSlot(13.5, true, 5.6, 3.0);
    addPlacement(resume, 'rom', geom, g.splitAt(foot, ['trace']), 0.6, refOr(resume, 'U2'), partOr(resume, '27C256 · ROM'));
  }
  const edu = take('education');
  if (edu) {
    const { geom, foot } = spokeSlot(-13.5, true, 8, 3.4);
    addPlacement(edu, 'eeprom', geom, g.splitAt(foot, ['trace']), 0.45, refOr(edu, 'U3'), partOr(edu, '24C02 ×4 · EEPROM'));
  }
  const skills = take('skills');
  if (skills) {
    const { geom, foot } = spokeSlot(-13.5, false, 7, 3.4);
    addPlacement(skills, 'passives', geom, g.splitAt(foot, ['trace']), 0.5, refOr(skills, 'RN1'), partOr(skills, 'PASSIVE ARRAY'));
  }

  // ---- experience ECUs on the north side of the bus ring ----
  const exps = byKind('experience');
  const expOnRing = exps.slice(0, 5);
  {
    const n = expOnRing.length;
    const span = Math.min(10 * (n - 1), 34);
    // first (most recent) gets the centre, the rest alternate outwards
    const xs = Array.from({ length: n }, (_, i) => (n === 1 ? 0 : -span / 2 + (span * i) / (n - 1)));
    const order = xs.map((x, i) => ({ x, i })).sort((a, b) => Math.abs(a.x) - Math.abs(b.x) || a.x - b.x);
    expOnRing.forEach((t, k) => {
      used.add(t);
      const x = order[k].x;
      const geom = besideRoad({ x, z: -RZ }, { x: 0, z: -1 }, BUS_W / 2, 6.4, 4.4);
      addPlacement(t, 'ecu', geom, ringAt({ x, z: -RZ }), 1.15, refOr(t, `U${10 + k}`), partOr(t, `ECU-${String(k + 1).padStart(2, '0')}`));
    });
  }

  // ---- contact: I/O connector hanging over the east board edge ----
  const contact = take('contact');
  if (contact) {
    const geom = besideRoad({ x: PX, z: 0 }, { x: 1, z: 0 }, TW / 2, 9, 4);
    addPlacement(contact, 'connector', geom, pE, 1.3, refOr(contact, 'J1'), partOr(contact, 'I/O · 2×10'));
  }

  // ---- module slots (projects + anything left over) ----
  const slots: Slot[] = [];
  const S = (fx: number, fz: number, dx: number, dz: number, road: 'bus' | 'trace', maxW = 8) =>
    slots.push({ foot: { x: fx, z: fz }, dir: { x: dx, z: dz }, roadHalf: road === 'bus' ? BUS_W / 2 : TW / 2, maxW, road });
  // inner columns (beside the ring, outside it) — closest to spawn: featured first
  S(-RX, -6.2, -1, 0, 'bus'); S(RX, -6.2, 1, 0, 'bus'); S(-RX, 6.2, -1, 0, 'bus'); S(RX, 6.2, 1, 0, 'bus');
  // south band (inside perimeter)
  S(-10, PZ, 0, -1, 'trace'); S(10, PZ, 0, -1, 'trace');
  // outer columns (inside perimeter, west/east)
  S(-PX, -9, 1, 0, 'trace'); S(PX, -9, -1, 0, 'trace'); S(-PX, 9, 1, 0, 'trace'); S(PX, 9, -1, 0, 'trace');
  S(-21, PZ, 0, -1, 'trace'); S(21, PZ, 0, -1, 'trace');
  S(-21, -PZ, 0, 1, 'trace', 6.4); S(21, -PZ, 0, 1, 'trace', 6.4);
  S(-PX, -20, 1, 0, 'trace'); S(PX, -20, -1, 0, 'trace'); S(-PX, 20, 1, 0, 'trace'); S(PX, 20, -1, 0, 'trace');
  S(-32, PZ, 0, -1, 'trace'); S(32, PZ, 0, -1, 'trace');
  S(-32, -PZ, 0, 1, 'trace', 6.4); S(32, -PZ, 0, 1, 'trace', 6.4);
  S(-10, -PZ, 0, 1, 'trace', 6.4); S(10, -PZ, 0, 1, 'trace', 6.4);
  // overflow: outside the perimeter (board grows to fit)
  for (let k = 0; k < 12; k++) {
    const x = -40 + (k % 6) * 16;
    if (k < 6) S(x, -PZ, 0, -1, 'trace', 6.4); else S(x, PZ, 0, 1, 'trace', 6.4);
  }

  const rest = targets.filter((t) => !used.has(t) && t.kind !== 'testpoint');
  // featured first, otherwise keep pipeline order
  rest.sort((a, b) => Number(!!b.featured) - Number(!!a.featured));
  const freeSlots = slots.slice();
  let modIdx = 0;
  for (const t of rest) {
    const W = t.featured ? 8 : 6.4, D = t.featured ? 5.4 : 4.4;
    const si = freeSlots.findIndex((s) => {
      const w = Math.min(W, s.maxW);
      const geom = besideRoad(s.foot, s.dir, s.roadHalf, w, D);
      return !occupied.some((o) => rectsOverlap(o, geom.body, 0.6) || rectsOverlap(o, geom.pad, 0.3));
    });
    if (si < 0) continue; // should never happen (overflow slots)
    const s = freeSlots.splice(si, 1)[0];
    const w = Math.min(W, s.maxW);
    const geom = besideRoad(s.foot, s.dir, s.roadHalf, w, D);
    const foot = s.road === 'bus' ? ringAt(s.foot) : perimAt(s.foot);
    const style: Style = t.kind === 'experience' ? 'ecu' : 'module';
    modIdx++;
    addPlacement(t, style, geom, foot, style === 'ecu' ? 1.15 : 0.75, refOr(t, `M${modIdx}`),
      partOr(t, `MOD-${(hashStr(t.id) & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`));
  }

  // filler chips in a few unused slots so the board stays dense
  const fillers: FillerChip[] = [];
  const fillerParts = ['TJA1050 · CAN XCVR', 'AMS1117-3.3', 'W25Q32 · FLASH', '74HC595', 'LM358', 'MCP2515 · CAN'];
  let fi = 0;
  for (const s of freeSlots) {
    if (fi >= fillerParts.length) break;
    if (Math.abs(s.foot.z) > PZ + 1 || Math.abs(s.foot.x) > PX + 1) continue;
    const W = 4.2, D = 3.2;
    const geom = besideRoad(s.foot, s.dir, s.roadHalf, W, D);
    // fillers sit back from the road (no pad)
    if (occupied.some((o) => rectsOverlap(o, geom.body, 0.8))) continue;
    if (Math.abs(s.foot.z) > PZ - 1 && Math.abs(s.foot.x) > 30) continue; // keep corners open
    fillers.push({ body: geom.body, ref: `U${30 + fi}`, part: fillerParts[fi], height: 0.55 });
    occupied.push(geom.body);
    fi++;
  }

  // ---- testpoints: small pads off the main traces ----
  const tps = byKind('testpoint');
  const tpCands: { foot: V2; dir: V2; half: number; road: 'bus' | 'trace' }[] = [
    { foot: { x: -7, z: 0 }, dir: { x: 0, z: 1 }, half: TW / 2, road: 'trace' },
    { foot: { x: 0, z: 10.5 }, dir: { x: 1, z: 0 }, half: TW / 2, road: 'trace' },
    { foot: { x: 37, z: 0 }, dir: { x: 0, z: -1 }, half: TW / 2, road: 'trace' },
    { foot: { x: 12, z: RZ }, dir: { x: 0, z: -1 }, half: BUS_W / 2, road: 'bus' },
    { foot: { x: -38, z: 0 }, dir: { x: 0, z: 1 }, half: TW / 2, road: 'trace' },
    { foot: { x: 6, z: PZ }, dir: { x: 0, z: 1 }, half: TW / 2, road: 'trace' },
    { foot: { x: -5, z: -RZ }, dir: { x: 0, z: 1 }, half: BUS_W / 2, road: 'bus' },
    { foot: { x: 40, z: -PZ }, dir: { x: 0, z: -1 }, half: TW / 2, road: 'trace' },
    { foot: { x: -44, z: -PZ }, dir: { x: 0, z: -1 }, half: TW / 2, road: 'trace' },
    { foot: { x: 44, z: PZ }, dir: { x: 0, z: 1 }, half: TW / 2, road: 'trace' },
  ];
  let tpi = 0;
  for (const t of tps) {
    used.add(t);
    while (tpi < tpCands.length) {
      const c = tpCands[tpi++];
      const off = c.half + 1.9;
      const pc = { x: c.foot.x + c.dir.x * off, z: c.foot.z + c.dir.z * off };
      const pad: Rect = { x: pc.x, z: pc.z, w: TP_R * 2, d: TP_R * 2 };
      if (occupied.some((o) => rectsOverlap(o, pad, 0.8))) continue;
      const foot = c.road === 'bus' ? ringAt(c.foot) : g.splitAt(c.foot, ['trace']);
      const n = placements.filter((p) => p.style === 'testpoint').length + 1;
      addPlacement(t, 'testpoint', { body: pad, pad, padC: pc, out: { x: 0, z: 0 }, heading: headingOf(c.dir.x, c.dir.z) },
        foot, 0.02, refOr(t, `TP${n}`), '', 'thin');
      break;
    }
  }

  // ---- board extents (grow if overflow slots were used) ----
  let hx = PX + 8, hz = PZ + 8;
  for (const p of placements) {
    if (p.style === 'connector') continue;
    hx = Math.max(hx, Math.abs(p.body.x) + p.body.w / 2 + 4);
    hz = Math.max(hz, Math.abs(p.body.z) + p.body.d / 2 + 4);
  }
  const half = { x: hx, z: hz };
  // keep the I/O connector overhanging the (possibly grown) edge
  for (const p of placements) {
    if (p.style !== 'connector') continue;
    const dx = hx + 0.6 - (p.body.x + p.body.w / 2);
    p.body.x += dx;
  }

  // ---- colliders (car + physics statics) ----
  const colliders: Collider[] = [];
  for (const p of placements) {
    if (p.style === 'testpoint') continue;
    // pins / standoffs stick out a little
    const m = p.style === 'cpu' ? 0.55 : p.style === 'rom' || p.style === 'eeprom' ? 0.3 : 0.1;
    colliders.push({ x: p.body.x, z: p.body.z, w: p.body.w + m * 2, d: p.body.d + m * 2, h: p.height + 0.2 });
  }
  for (const f of fillers) colliders.push({ ...f.body, w: f.body.w + 0.5, d: f.body.d + 0.5, h: f.height });

  // ---- decor: small static parts in free space ----
  const roadsSegs: [V2, V2, number][] = g.liveEdges().map((e) => [g.nodes[e.a], g.nodes[e.b],
    e.style === 'bus' ? BUS_W / 2 : e.style === 'thin' ? 0.4 : TW / 2]);
  const blocked = (p: V2, rad: number) => {
    if (Math.abs(p.x) > hx - 3 || Math.abs(p.z) > hz - 3) return true;
    for (const o of occupied) if (inRect(p, o, rad + 0.9)) return true;
    for (const [a, b, h] of roadsSegs) if (segDist(p, a, b) < h + rad + 0.9) return true;
    // credits block (bottom-left) and owner silkscreen (top-left)
    if (p.x < -6 && p.z > PZ + 1) return true;
    if (p.x < 30 && p.z < -PZ - 1) return true;
    return false;
  };
  const decor: DecorItem[] = [];
  const DK: Record<DecorKind, [number, number, number]> = {
    'smd-r': [0.95, 0.5, 0.22], 'smd-c': [0.95, 0.5, 0.38], ecap: [1.5, 1.5, 1.6], xtal: [1.6, 0.65, 0.42],
    ic: [1.5, 1.1, 0.4], ind: [1.4, 1.4, 0.75], reg: [1.7, 1.3, 0.55],
  };
  const addDecor = (kind: DecorKind, x: number, z: number, rot: 0 | 1) => {
    const [w0, d0, h] = DK[kind];
    const w = rot ? d0 : w0, d = rot ? w0 : d0;
    decor.push({ kind, x, z, rot, w, d, h });
    const r: Rect = { x, z, w, d };
    occupied.push(r);
    colliders.push({ ...r, h }); // even the low SMD parts: driving through a visible part looks broken
  };
  // decoupling caps hugging the CPU corners
  if (about) {
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      addDecor('smd-c', sx * 6.2, sz * 5.4, 0);
      addDecor('smd-c', sx * 5.4, sz * 6.2, 1);
    }
    addDecor('xtal', -6.8, -8.6, 0);
    addDecor('ecap', 7.2, -9.6, 0);
  }
  // clusters elsewhere
  const kinds: DecorKind[] = ['smd-r', 'smd-r', 'smd-c', 'smd-c', 'ic', 'xtal', 'ind', 'ecap', 'reg'];
  let tries = 0;
  let clusters = 0;
  while (clusters < 34 && tries++ < 4000) {
    const p = { x: (R() * 2 - 1) * (hx - 4), z: (R() * 2 - 1) * (hz - 4) };
    const kind = kinds[Math.floor(R() * kinds.length)];
    const rot: 0 | 1 = R() < 0.5 ? 0 : 1;
    const small = kind === 'smd-r' || kind === 'smd-c';
    const count = small ? 2 + Math.floor(R() * 3) : 1;
    const [w0, d0] = DK[kind];
    const stepAxis = rot ? { x: (w0 > d0 ? d0 : w0) + 0.35, z: 0 } : { x: 0, z: (w0 > d0 ? d0 : w0) + 0.35 };
    const pts: V2[] = [];
    for (let i = 0; i < count; i++) pts.push({ x: p.x + stepAxis.x * i, z: p.z + stepAxis.z * i });
    const rad = Math.max(w0, d0) / 2;
    if (pts.some((q) => blocked(q, rad))) continue;
    pts.forEach((q) => addDecor(kind, q.x, q.z, rot));
    clusters++;
  }

  // ---- dynamic passives (tumble when hit) ----
  const passives: PassiveSpawn[] = [];
  const pBlocked = (p: V2, rad: number) => {
    if (Math.abs(p.x) > hx - 2 || Math.abs(p.z) > hz - 2) return true;
    for (const o of occupied) if (inRect(p, o, rad + 0.5)) return true;
    for (const pl of placements) if (Math.hypot(p.x - pl.pad.x, p.z - pl.pad.z) < 4.2) return true;
    if (Math.hypot(p.x - spawn.x, p.z - spawn.z) < 5) return true;
    for (const q of passives) if (Math.hypot(p.x - q.x, p.z - q.z) < rad + 0.9) return true;
    return false;
  };
  // bowling formation of electrolytic cans in the SE quadrant of the ring (apex towards the CPU)
  const bowling = { x: 11, z: 7.8 };
  for (let row = 0; row < 4; row++) {
    for (let k = 0; k <= row; k++) {
      const p = { x: bowling.x + row * 1.05, z: bowling.z + (k - row / 2) * 1.12 };
      passives.push({ kind: 'ecap', x: p.x, z: p.z, rot: R() * Math.PI * 2 });
    }
  }
  // a little stack of DIP "crates" next to the bowling pins
  passives.push({ kind: 'dip', x: 18.5, z: 4.2, rot: 0 });
  passives.push({ kind: 'dip', x: 18.5, z: 5.2, rot: 0 });
  passives.push({ kind: 'dip', x: 18.5, z: 4.7, rot: Math.PI / 2, y: 0.55 });
  const scatter = (kind: PassiveKind, n: number, area: Rect, rad: number) => {
    let placed = 0, t = 0;
    while (placed < n && t++ < 600) {
      const p = { x: area.x + (R() - 0.5) * area.w, z: area.z + (R() - 0.5) * area.d };
      if (pBlocked(p, rad)) continue;
      passives.push({ kind, x: p.x, z: p.z, rot: R() * Math.PI * 2 });
      placed++;
    }
  };
  // skills = passive field (SW of the CPU)
  scatter('res', 6, { x: -13, z: 11, w: 16, d: 4 }, 0.6);
  scatter('boxcap', 4, { x: -13, z: 11, w: 16, d: 4 }, 0.5);
  scatter('ecap', 2, { x: -18, z: 11, w: 8, d: 4 }, 0.5);
  // inner ring north corners
  scatter('xtal', 3, { x: -13, z: -11.5, w: 16, d: 3 }, 0.6);
  scatter('boxcap', 3, { x: 13, z: -11.5, w: 16, d: 3 }, 0.5);
  // out on the roads / bands
  scatter('dip', 4, { x: 0, z: 25, w: 30, d: 8 }, 0.6);
  scatter('res', 4, { x: 0, z: 25, w: 40, d: 8 }, 0.6);
  scatter('xtal', 3, { x: -38, z: 0, w: 14, d: 50 }, 0.6);
  scatter('ecap', 2, { x: 38, z: 0, w: 14, d: 50 }, 0.5);
  scatter('boxcap', 3, { x: 0, z: -28, w: 60, d: 6 }, 0.5);

  const mountHoles = [
    { x: -hx + 3.6, z: -hz + 3.6 }, { x: hx - 3.6, z: -hz + 3.6 },
    { x: -hx + 3.6, z: hz - 3.6 }, { x: hx - 3.6, z: hz - 3.6 },
  ];
  const fiducials = [{ x: -hx + 7.5, z: -hz + 2.6 }, { x: hx - 7.5, z: hz - 2.6 }, { x: hx - 2.6, z: -hz + 7.5 }];

  // ---- stitching vias beside long traces ----
  const vias: V2[] = [];
  for (const e of g.liveEdges()) {
    if (e.style !== 'trace' || e.len < 7) continue;
    const a = g.nodes[e.a], b = g.nodes[e.b];
    const ux = (b.x - a.x) / e.len, uz = (b.z - a.z) / e.len;
    for (let s = 3.5; s < e.len - 3; s += 8.5) {
      const side = R() < 0.5 ? -1 : 1;
      const off = TW / 2 + 0.75;
      for (const k of [0, 1]) {
        const p = { x: a.x + ux * (s + k * 0.95) - uz * off * side, z: a.z + uz * (s + k * 0.95) + ux * off * side };
        if (occupied.some((o) => inRect(p, o, 0.6))) continue;
        if (roadsSegs.some(([q0, q1, h]) => segDist(p, q0, q1) < h + 0.45)) continue;
        vias.push(p);
      }
    }
  }

  const byId = new Map(placements.map((p) => [p.target.id, p]));
  return {
    half, ring: { rx: RX, rz: RZ, r: RR, lane: BUS_LANE, gap: BUS_GAP }, perim: { rx: PX, rz: PZ, r: PR },
    graph: g, placements, byId, fillers, decor, passives, colliders, spawn, mountHoles, fiducials, vias, bowling,
  };
}
