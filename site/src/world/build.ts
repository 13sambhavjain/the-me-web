// Builds every static mesh of the board (merged per material) plus the per-target visuals
// (labels, pins, status LEDs) that the runtime animates.

import {
  Box3, BoxGeometry, Color, CylinderGeometry, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3, type Texture,
} from 'three';
import type { WorldData } from '../types';
import { FlatBuilder, MergeBuilder } from './geo';
import { BUS_GAP, BUS_LANE, TW, TP_R, roundedRect, type Layout, type Placement, type Rect } from './layout';
import { basicAdditive, type Mats } from './materials';
import { PAL } from './palette';
import { SilkCollector } from './silk';
import { benchTexture, buildAtlas, drawBoardTexture, drawMarking, fitText, radialTexture, softRectTexture, type Cell, type LabelReq } from './textures';
import { MONO } from './palette';

export interface TargetVis {
  p: Placement;
  label: Mesh | null;
  labelMat: MeshBasicMaterial | null;
  gull: number[];
  header: number[];
  led: number;
  pick: Box3;
  topY: number;
  visited: boolean;
  boot: number;     // boot progress 0..1, or -1 when idle
  flash: number;    // highlight after open (fades)
  hover: number;
  /** Last pin colour state written (0 animating, 1 idle, 2 visited) — avoids rewriting every frame. */
  _pinState: number;
}

export interface Built {
  group: Group;
  targets: TargetVis[];
  byId: Map<string, TargetVis>;
  gull: InstancedMesh;
  gullBase: Color[];
  header: InstancedMesh;
  headerBase: Color[];
  leds: InstancedMesh;
  halos: InstancedMesh;
  ledPos: Vector3[];
  ledKind: ('status' | 'power' | 'heartbeat' | 'tp')[];
  ledOwner: number[];  // index into targets or -1
  cube: { pos: Vector3; size: number } | null;
  boardMesh: Mesh;
  textures: Texture[];
}

const SILVER = new Color(0.74, 0.76, 0.78);
const GOLDPIN = new Color(0.86, 0.68, 0.32);

const C = {
  epoxy: 0x16181a, epoxyTop: 0x1f2225, alu: 0xa7aeb3, aluDark: 0x7f878c, plate: 0x0c1512, header: 0x131517,
  brass: 0xc9a24a, silver: 0xc8ccd0, tan: 0xb39463, black: 0x101112, sleeve: 0x14213a, sleeve2: 0x101614, stripe: 0xc9ccc4,
};

export function buildWorld(L: Layout, data: WorldData, quality: 'high' | 'low', mats: Mats, aniso: number): Built {
  const group = new Group();
  group.name = 'board';
  const textures: Texture[] = [];
  const hx = L.half.x, hz = L.half.z;

  // ---------------- board, edge, bench ----------------
  const silk = new SilkCollector();
  const boardTex = drawBoardTexture(L, data, quality, aniso, silk);
  textures.push(boardTex);
  mats.board.map = boardTex;
  const boardGeo = new PlaneGeometry(hx * 2, hz * 2, 28, 20);
  boardGeo.rotateX(-Math.PI / 2);
  const boardMesh = new Mesh(boardGeo, mats.board);
  boardMesh.name = 'board-top';
  group.add(boardMesh);
  const edge = new Mesh(new BoxGeometry(hx * 2, 1.6, hz * 2), mats.boardEdge);
  edge.position.y = -0.8 - 0.004;
  group.add(edge);
  const bt = benchTexture();
  bt.repeat.set(60, 60);
  textures.push(bt);
  const bench = new Mesh(new PlaneGeometry(600, 600), new MeshBasicMaterial({ map: bt, color: 0xffffff }));
  bench.rotation.x = -Math.PI / 2;
  bench.position.y = -1.62;
  group.add(bench);
  const shadowTex = softRectTexture(256, 0.14);
  textures.push(shadowTex);
  const shadow = new Mesh(new PlaneGeometry(hx * 2 + 16, hz * 2 + 16),
    new MeshBasicMaterial({ color: 0x000000, map: shadowTex, transparent: true, opacity: 0.8, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.6;
  group.add(shadow);

  // ---------------- builders ----------------
  const flat = new FlatBuilder();
  const chipMB = new MergeBuilder(), metalMB = new MergeBuilder(), plasticMB = new MergeBuilder();
  const gullM: Matrix4[] = [], gullC: Color[] = [];
  const headM: Matrix4[] = [], headC: Color[] = [];
  const box = new BoxGeometry(1, 1, 1);
  const cyl = new CylinderGeometry(1, 1, 1, 18);
  const cyl6 = new CylinderGeometry(1, 1, 1, 6);
  const m4 = new Matrix4(), q = new Quaternion(), v = new Vector3(), s = new Vector3();
  const yAxis = new Vector3(0, 1, 0);

  const addBox = (mb: MergeBuilder, x: number, y: number, z: number, w: number, h: number, d: number, col: number, ry = 0) =>
    mb.add(box, x, y, z, col, [0, ry, 0], [w, h, d]);
  const addGull = (x: number, z: number, ry: number) => {
    q.setFromAxisAngle(yAxis, ry);
    gullM.push(new Matrix4().compose(v.set(x, 0.09, z), q, s.set(0.17, 0.08, 0.52)));
    gullC.push(SILVER.clone());
    return gullM.length - 1;
  };
  const addHeader = (x: number, z: number, y0: number, len = 0.62) => {
    headM.push(new Matrix4().compose(v.set(x, y0 + len / 2, z), q.identity(), s.set(0.14, len, 0.14)));
    headC.push(GOLDPIN.clone());
    return headM.length - 1;
  };

  /** QFP/SOIC package with gull-wing pins + footprint pads. Returns pin indices clockwise from north-west. */
  const pkg = (r: Rect, h: number, sides: string, per: number, top = true) => {
    addBox(chipMB, r.x, 0.06 + h / 2, r.z, r.w, h, r.d, C.epoxy);
    if (top) addBox(chipMB, r.x, 0.06 + h + 0.012, r.z, r.w - 0.5, 0.025, r.d - 0.5, C.epoxyTop);
    const idx: number[] = [];
    const along = (len: number, i: number, n: number) => -len / 2 + 0.55 + ((len - 1.1) * i) / Math.max(1, n - 1);
    if (sides.includes('n')) for (let i = 0; i < per; i++) {
      const x = r.x + along(r.w, i, per), z = r.z - r.d / 2 - 0.22;
      idx.push(addGull(x, z, 0)); flat.rect(x, z - 0.12, 0.26, 0.72, 0.016);
    }
    if (sides.includes('e')) for (let i = 0; i < per; i++) {
      const z = r.z + along(r.d, i, per), x = r.x + r.w / 2 + 0.22;
      idx.push(addGull(x, z, Math.PI / 2)); flat.rect(x + 0.12, z, 0.72, 0.26, 0.016);
    }
    if (sides.includes('s')) for (let i = per - 1; i >= 0; i--) {
      const x = r.x + along(r.w, i, per), z = r.z + r.d / 2 + 0.22;
      idx.push(addGull(x, z, 0)); flat.rect(x, z + 0.12, 0.26, 0.72, 0.016);
    }
    if (sides.includes('w')) for (let i = per - 1; i >= 0; i--) {
      const z = r.z + along(r.d, i, per), x = r.x - r.w / 2 - 0.22;
      idx.push(addGull(x, z, Math.PI / 2)); flat.rect(x - 0.12, z, 0.72, 0.26, 0.016);
    }
    return idx;
  };

  // ---------------- copper: roads, bus, pads, vias, holes ----------------
  const g = L.graph;
  for (const e of g.liveEdges()) {
    if (e.style === 'bus') continue;
    const a = g.nodes[e.a], b = g.nodes[e.b];
    const w = e.style === 'thin' ? 0.45 : TW;
    flat.segment(a.x, a.z, b.x, b.z, w, 0.012);
  }
  // round joins at nodes of trace/stub edges
  g.nodes.forEach((n, i) => {
    let w = 0;
    for (const ei of g.adj[i]) {
      const e = g.edges[ei];
      if (e.dead || e.style === 'bus') continue;
      w = Math.max(w, e.style === 'thin' ? 0.45 : TW);
    }
    if (w > 0) flat.disc(n.x, n.z, w / 2, 0.012, 18);
  });
  {
    const off = (BUS_LANE + BUS_GAP) / 2;
    for (const sgn of [-1, 1]) {
      flat.polyline(roundedRect(L.ring.rx + sgn * off, L.ring.rz + sgn * off, L.ring.r + sgn * off, 10), BUS_LANE, 0.013, true);
    }
  }
  for (const p of L.placements) {
    if (p.style === 'testpoint') { flat.disc(p.pad.x, p.pad.z, TP_R, 0.016, 24); continue; }
    flat.roundRect(p.pad.x, p.pad.z, p.pad.w, p.pad.d, 0.35, 0.015);
  }
  for (const via of L.vias) flat.ring(via.x, via.z, 0.17, 0.42, 0.014, 12);
  for (const m of L.mountHoles) flat.ring(m.x, m.z, 1.05, 1.85, 0.014, 32);
  for (const f of L.fiducials) flat.disc(f.x, f.z, 0.42, 0.014, 16);

  // ---------------- targets ----------------
  const targets: TargetVis[] = [];
  const labelJobs: { req: LabelReq; place: (cell: Cell) => void }[] = [];
  const atlasLabels: { vis: TargetVis | null; cell?: Cell; x: number; y: number; z: number; w: number; d: number }[] = [];
  let cube: Built['cube'] = null;
  const ledPos: Vector3[] = [];
  const ledKind: Built['ledKind'] = [];
  const ledOwner: number[] = [];

  const queueLabel = (vis: TargetVis | null, x: number, y: number, z: number, w: number, d: number, draw: LabelReq['draw']) => {
    const entry = { vis, x, y, z, w, d } as (typeof atlasLabels)[number];
    atlasLabels.push(entry);
    labelJobs.push({ req: { w, d, draw }, place: (cell) => { entry.cell = cell; } });
  };

  for (const p of L.placements) {
    const b = p.body;
    const vis: TargetVis = {
      p, label: null, labelMat: null, gull: [], header: [], led: -1,
      pick: new Box3(), topY: p.height, visited: false, boot: -1, flash: 0, hover: 0, _pinState: -1,
    };
    const mark = drawMarking(p, data.owner);
    switch (p.style) {
      case 'cpu': {
        vis.gull = pkg(b, p.height, 'nesw', 14);
        queueLabel(vis, b.x, 0.06 + p.height + 0.03, b.z, b.w - 0.7, b.d - 0.7, mark);
        break;
      }
      case 'rom': {
        const horiz = b.w >= b.d;
        vis.gull = pkg(b, p.height, horiz ? 'ns' : 'ew', 10);
        queueLabel(vis, b.x, 0.06 + p.height + 0.03, b.z, b.w - 0.5, b.d - 0.4, mark);
        break;
      }
      case 'ecu': {
        const h = p.height;
        addBox(metalMB, b.x, 0.05 + h / 2, b.z, b.w, h, b.d, C.alu);
        // mounting ears + base lip
        addBox(metalMB, b.x, 0.08, b.z, b.w + 0.7, 0.12, b.d - 1.4, C.aluDark);
        // connector strip on the back edge with header pins
        const back = { x: -p.out.x, z: -p.out.z };
        const horiz = Math.abs(p.out.z) > 0.5; // pad north/south → strip runs along x
        const stripLen = (horiz ? b.w : b.d) - 1.2;
        const sc = { x: b.x + back.x * ((horiz ? b.d : b.w) / 2 - 0.55), z: b.z + back.z * ((horiz ? b.d : b.w) / 2 - 0.55) };
        addBox(plasticMB, sc.x, h + 0.25, sc.z, horiz ? stripLen : 0.8, 0.4, horiz ? 0.8 : stripLen, C.header);
        const n = 9;
        for (let i = 0; i < n; i++) {
          const t = -stripLen / 2 + 0.4 + ((stripLen - 0.8) * i) / (n - 1);
          for (const row of [-0.18, 0.18]) {
            const x = horiz ? sc.x + t : sc.x + row, z = horiz ? sc.z + row : sc.z + t;
            vis.header.push(addHeader(x, z, h + 0.3, 0.42));
          }
        }
        // label plate on the front part of the lid
        const plateD = (horiz ? b.d : b.w) - 1.6;
        const pc = { x: b.x + p.out.x * 0.45, z: b.z + p.out.z * 0.45 };
        const pw = horiz ? b.w - 0.6 : plateD, pd = horiz ? plateD : b.d - 0.6;
        addBox(chipMB, pc.x, h + 0.06, pc.z, pw, 0.04, pd, 0x15181a);
        queueLabel(vis, pc.x, h + 0.09, pc.z, pw - 0.2, pd - 0.15, mark);
        break;
      }
      case 'module': {
        const plateY = 0.62, plateH = 0.12, top = plateY + plateH;
        // standoffs
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          metalMB.add(cyl6, b.x + sx * (b.w / 2 - 0.45), plateY / 2, b.z + sz * (b.d / 2 - 0.45), C.brass, [0, 0, 0], [0.2, plateY, 0.2]);
        }
        addBox(plasticMB, b.x, plateY + plateH / 2, b.z, b.w, plateH, b.d, C.plate);
        if (p.featured) {
          const y = top + 0.004, t = 0.16;
          flat.rect(b.x, b.z - b.d / 2 + t / 2, b.w, t, y); flat.rect(b.x, b.z + b.d / 2 - t / 2, b.w, t, y);
          flat.rect(b.x - b.w / 2 + t / 2, b.z, t, b.d, y); flat.rect(b.x + b.w / 2 - t / 2, b.z, t, b.d, y);
        }
        // header strip along the back edge
        const horiz = Math.abs(p.out.z) > 0.5;
        const depth = horiz ? b.d : b.w, len = (horiz ? b.w : b.d) - 1.1;
        const back = { x: -p.out.x, z: -p.out.z };
        const hc = { x: b.x + back.x * (depth / 2 - 0.55), z: b.z + back.z * (depth / 2 - 0.55) };
        addBox(plasticMB, hc.x, top + 0.2, hc.z, horiz ? len : 0.5, 0.4, horiz ? 0.5 : len, C.header);
        const n = Math.max(6, Math.round(len / 0.55));
        for (let i = 0; i < n; i++) {
          const t = -len / 2 + 0.3 + ((len - 0.6) * i) / (n - 1);
          vis.header.push(addHeader(horiz ? hc.x + t : hc.x, horiz ? hc.z : hc.z + t, top + 0.3, 0.5));
        }
        // label area = plate minus the header band
        const lc = { x: b.x + p.out.x * 0.5, z: b.z + p.out.z * 0.5 };
        const lw = horiz ? b.w - 0.5 : b.w - 1.4, ld = horiz ? b.d - 1.4 : b.d - 0.5;
        // reserve a corner for the main IC (or the cubekit cube)
        const wide = lw >= ld;
        const icS = Math.min(1.7, Math.min(lw, ld) * 0.42);
        const ic = wide
          ? { x: lc.x + lw / 2 - icS / 2 - 0.35, z: lc.z }
          : { x: lc.x, z: lc.z + ld / 2 - icS / 2 - 0.35 };
        const textW = wide ? lw - icS - 0.8 : lw, textD = wide ? ld : ld - icS - 0.8;
        const tc = wide ? { x: lc.x - (icS + 0.6) / 2, z: lc.z } : { x: lc.x, z: lc.z - (icS + 0.6) / 2 };
        const isCube = /cube/i.test(p.target.id) || /cube/i.test(p.target.label);
        if (isCube) {
          cube = { pos: new Vector3(ic.x, top, ic.z), size: icS * 0.92 };
        } else {
          const r = { x: ic.x, z: ic.z, w: icS, d: icS };
          chipMB.add(box, r.x, top + 0.14, r.z, C.epoxy, [0, 0, 0], [icS, 0.26, icS]);
          // QFN-ish pads around
          for (let k = 0; k < 4; k++) {
            const t = -icS / 2 + 0.25 + ((icS - 0.5) * k) / 3;
            flat.rect(r.x + t, r.z - icS / 2 - 0.12, 0.12, 0.22, top + 0.004);
            flat.rect(r.x + t, r.z + icS / 2 + 0.12, 0.12, 0.22, top + 0.004);
          }
        }
        queueLabel(vis, tc.x, top + 0.006, tc.z, textW, textD, mark);
        vis.topY = top;
        break;
      }
      case 'eeprom': {
        // four SOIC-8 in the back half, silkscreen label in the front half
        const horiz = Math.abs(p.out.z) > 0.5;
        const back = { x: -p.out.x, z: -p.out.z };
        const bc = { x: b.x + back.x * (horiz ? b.d : b.w) * 0.22, z: b.z + back.z * (horiz ? b.d : b.w) * 0.22 };
        for (let k = 0; k < 4; k++) {
          const t = -1.5 * 1.9 + k * 1.9;
          const r: Rect = horiz ? { x: bc.x + t, z: bc.z, w: 1.05, d: 1.3 } : { x: bc.x, z: bc.z + t, w: 1.3, d: 1.05 };
          vis.gull.push(...pkg(r, 0.42, horiz ? 'ew' : 'ns', 4, false));
        }
        const lc = { x: b.x + p.out.x * (horiz ? b.d : b.w) * 0.3, z: b.z + p.out.z * (horiz ? b.d : b.w) * 0.3 };
        queueLabel(vis, lc.x, 0.03, lc.z, horiz ? b.w : b.w * 0.4, horiz ? b.d * 0.4 : b.d, mark);
        break;
      }
      case 'passives': {
        // resistor network: 2 rows of SMD parts in the back half
        const horiz = Math.abs(p.out.z) > 0.5;
        const back = { x: -p.out.x, z: -p.out.z };
        const bc = { x: b.x + back.x * (horiz ? b.d : b.w) * 0.22, z: b.z + back.z * (horiz ? b.d : b.w) * 0.22 };
        for (let row = 0; row < 2; row++) for (let k = 0; k < 7; k++) {
          const t = -3 + k;
          const rr = (row - 0.5) * 0.9;
          const x = horiz ? bc.x + t * 0.95 : bc.x + rr, z = horiz ? bc.z + rr : bc.z + t * 0.95;
          const isC = (k + row) % 2 === 0;
          const ry = horiz ? Math.PI / 2 : 0;
          addBox(plasticMB, x, 0.2, z, 0.45, 0.32, 0.6, isC ? C.tan : C.black, ry);
          metalMB.add(box, x + (horiz ? 0 : 0), 0.2, z + (horiz ? 0 : 0), C.silver, [0, ry, 0], [0.5, 0.3, 0.12]);
          vis.header.push(addHeader(x, z, 0.36, 0.06));
        }
        const lc = { x: b.x + p.out.x * (horiz ? b.d : b.w) * 0.3, z: b.z + p.out.z * (horiz ? b.d : b.w) * 0.3 };
        queueLabel(vis, lc.x, 0.03, lc.z, horiz ? b.w : b.w * 0.4, horiz ? b.d * 0.4 : b.d, mark);
        break;
      }
      case 'connector': {
        const h = p.height;
        // shroud walls (open top) + floor; header pins inside
        const wall = 0.32;
        addBox(plasticMB, b.x, 0.12, b.z, b.w, 0.2, b.d, C.header);
        addBox(plasticMB, b.x - b.w / 2 + wall / 2, h / 2, b.z, wall, h, b.d, C.header);
        addBox(plasticMB, b.x + b.w / 2 - wall / 2, h / 2, b.z, wall, h, b.d, C.header);
        addBox(plasticMB, b.x, h / 2, b.z - b.d / 2 + wall / 2, b.w, h, wall, C.header);
        addBox(plasticMB, b.x, h / 2, b.z + b.d / 2 - wall / 2, b.w, h, wall, C.header);
        // polarisation key notch + metal latches
        addBox(chipMB, b.x - b.w / 2 - 0.05, h * 0.55, b.z, 0.12, h * 0.6, 1.6, 0x0b0c0d);
        for (const sz of [-1, 1]) addBox(metalMB, b.x, h * 0.6, b.z + sz * (b.d / 2 + 0.12), 1.6, h * 0.9, 0.2, C.silver);
        for (let i = 0; i < 10; i++) {
          const z = b.z - b.d / 2 + 0.95 + ((b.d - 1.9) * i) / 9;
          for (const dx of [-0.55, 0.55]) vis.header.push(addHeader(b.x + dx, z, 0.22, 1.0));
        }
        // label printed on the board just north of the connector
        queueLabel(vis, b.x - 1.2, 0.03, b.z - b.d / 2 - 1.6, 6.2, 1.9, mark);
        break;
      }
      case 'testpoint':
        vis.topY = 0.05;
        break;
    }
    // status LED next to the pad (on the body side of the pad)
    {
      const side = { x: -p.out.x, z: -p.out.z };
      const perp = { x: side.z, z: -side.x };
      let lp: { x: number; z: number };
      if (p.style === 'testpoint') lp = { x: p.pad.x, z: p.pad.z };
      else {
        const halfAlong = (Math.abs(side.x) > 0.5 ? p.pad.d : p.pad.w) / 2;
        const halfDepth = (Math.abs(side.x) > 0.5 ? p.pad.w : p.pad.d) / 2;
        lp = { x: p.pad.x + perp.x * (halfAlong + 0.75) + side.x * (halfDepth - 0.3), z: p.pad.z + perp.z * (halfAlong + 0.75) + side.z * (halfDepth - 0.3) };
      }
      vis.led = ledPos.length;
      ledPos.push(new Vector3(lp.x, p.style === 'testpoint' ? 0.03 : 0.14, lp.z));
      ledKind.push(p.style === 'testpoint' ? 'tp' : 'status');
      ledOwner.push(targets.length);
      if (p.style !== 'testpoint') flat.rect(lp.x, lp.z, 0.75, 0.45, 0.015);
    }
    vis.pick.setFromCenterAndSize(new Vector3(b.x, (p.height + 0.1) / 2, b.z),
      new Vector3(Math.max(b.w, 2.2) + 0.6, p.height + 0.6, Math.max(b.d, 2.2) + 0.6));
    if (p.style !== 'testpoint') vis.pick.union(new Box3().setFromCenterAndSize(new Vector3(p.pad.x, 0.2, p.pad.z), new Vector3(p.pad.w, 0.4, p.pad.d)));
    targets.push(vis);
  }

  // decorative LEDs: power (red) + heartbeat (amber) near the CPU
  const about = L.placements.find((p) => p.style === 'cpu');
  if (about) {
    for (const [x, z, k] of [[-6.6, 6.9, 'power'], [-5.4, 6.9, 'heartbeat']] as const) {
      ledPos.push(new Vector3(about.body.x + x, 0.14, about.body.z + z));
      ledKind.push(k); ledOwner.push(-1);
      flat.rect(about.body.x + x, about.body.z + z, 0.75, 0.45, 0.015);
    }
  }

  // ---------------- filler chips + decor ----------------
  for (const f of L.fillers) {
    const horiz = f.body.w >= f.body.d;
    pkg(f.body, f.height, horiz ? 'ns' : 'ew', 7);
    queueLabel(null, f.body.x, 0.06 + f.height + 0.03, f.body.z, f.body.w - 0.4, f.body.d - 0.4, (ctx, W, H, ppu) => {
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const size = fitText(ctx, f.part, W - 0.4 * ppu, 0.5 * ppu, 600);
      ctx.font = `600 ${size}px ${MONO}`;
      ctx.fillText(f.part, W / 2, H * 0.45);
      ctx.globalAlpha = 0.5;
      ctx.font = `500 ${0.32 * ppu}px ${MONO}`;
      ctx.fillText(`${f.ref} · 2626`, W / 2, H * 0.78);
      ctx.globalAlpha = 1;
    });
  }
  for (const d of L.decor) {
    const ry = d.rot ? Math.PI / 2 : 0;
    const w0 = d.rot ? d.d : d.w, d0 = d.rot ? d.w : d.d; // un-rotated dims
    switch (d.kind) {
      case 'smd-r':
      case 'smd-c': {
        const body = d.kind === 'smd-r' ? 0x121314 : C.tan;
        plasticMB.add(box, d.x, d.h / 2 + 0.02, d.z, body, [0, ry, 0], [w0 * 0.62, d.h, d0]);
        for (const sx of [-1, 1]) {
          const ox = d.rot ? 0 : sx * w0 * 0.4, oz = d.rot ? sx * w0 * 0.4 : 0;
          metalMB.add(box, d.x + ox, d.h / 2 + 0.02, d.z + oz, C.silver, [0, ry, 0], [w0 * 0.2, d.h * 1.02, d0 * 1.02]);
          flat.rect(d.x + ox * 1.15, d.z + oz * 1.15, d.rot ? d.w + 0.1 : w0 * 0.34, d.rot ? w0 * 0.34 : d.d + 0.1, 0.015);
        }
        break;
      }
      case 'ecap': {
        const r = d.w / 2 - 0.05;
        plasticMB.add(cyl, d.x, d.h / 2 + 0.02, d.z, C.sleeve, [0, 0, 0], [r, d.h - 0.06, r]);
        metalMB.add(cyl, d.x, d.h - 0.01, d.z, C.silver, [0, 0, 0], [r * 0.93, 0.06, r * 0.93]);
        plasticMB.add(box, d.x - r * 0.98, d.h / 2, d.z, C.stripe, [0, 0, 0], [0.06, d.h * 0.85, r * 0.7]);
        break;
      }
      case 'xtal':
        metalMB.add(box, d.x, d.h / 2 + 0.06, d.z, C.silver, [0, ry, 0], [w0, d.h, d0]);
        plasticMB.add(box, d.x, 0.04, d.z, C.black, [0, ry, 0], [w0 + 0.1, 0.08, d0 + 0.1]);
        break;
      case 'ic': {
        const r: Rect = { x: d.x, z: d.z, w: d.w, d: d.d };
        pkg(r, d.h, d.rot ? 'ns' : 'ew', 4, false);
        break;
      }
      case 'ind':
        chipMB.add(box, d.x, d.h / 2 + 0.02, d.z, 0x2a2d2f, [0, ry, 0], [w0, d.h, d0]);
        metalMB.add(cyl, d.x, d.h + 0.03, d.z, 0x8a8f93, [0, 0, 0], [Math.min(w0, d0) * 0.35, 0.03, Math.min(w0, d0) * 0.35]);
        break;
      case 'reg':
        chipMB.add(box, d.x, d.h / 2 + 0.02, d.z, C.epoxy, [0, ry, 0], [w0 * 0.75, d.h, d0]);
        metalMB.add(box, d.x + (d.rot ? 0 : w0 * 0.42), 0.06, d.z + (d.rot ? w0 * 0.42 : 0), C.silver, [0, ry, 0], [w0 * 0.3, 0.1, d0 * 0.9]);
        break;
    }
  }

  // ---------------- labels (atlas) ----------------
  // chip markings + the board's silkscreen text share one atlas
  const atlas = buildAtlas([...labelJobs.map((j) => j.req), ...silk.labelReqs()], quality, aniso);
  textures.push(atlas.texture);
  labelJobs.forEach((j, i) => j.place(atlas.cells[i]));
  for (const m of silk.build(atlas.texture, atlas.cells.slice(labelJobs.length))) group.add(m);
  const staticLabelMB = new MergeBuilder();
  const plane = new PlaneGeometry(1, 1);
  plane.rotateX(-Math.PI / 2);
  for (const a of atlasLabels) {
    const cell = a.cell!;
    const geo = plane.clone();
    geo.scale(a.w, 1, a.d);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) ? cell.u1 : cell.u0, uv.getY(i) ? cell.v1 : cell.v0);
    }
    if (!a.vis) {
      geo.translate(a.x, a.y, a.z);
      // keep uv when merging: MergeBuilder keeps uv
      staticLabelMB.addMatrix(geo, new Matrix4(), 0xffffff);
      geo.dispose();
      continue;
    }
    const mat = new MeshBasicMaterial({ map: atlas.texture, transparent: true, depthWrite: false, color: new Color(PAL.silk).multiplyScalar(0.82) });
    mat.polygonOffset = true; mat.polygonOffsetFactor = -4; mat.polygonOffsetUnits = -4;
    const mesh = new Mesh(geo, mat);
    mesh.position.set(a.x, a.y, a.z);
    mesh.renderOrder = 2;
    group.add(mesh);
    a.vis.label = mesh;
    a.vis.labelMat = mat;
  }
  if (!staticLabelMB.empty) {
    const m = new MeshBasicMaterial({ map: atlas.texture, transparent: true, depthWrite: false, color: new Color(PAL.muted).multiplyScalar(0.8) });
    const mesh = new Mesh(staticLabelMB.build(), m);
    mesh.renderOrder = 2;
    group.add(mesh);
  }

  // ---------------- merged statics ----------------
  const goldMesh = new Mesh(flat.build(), mats.gold);
  goldMesh.name = 'copper';
  group.add(goldMesh);
  for (const [mb, mat, name] of [[chipMB, mats.chip, 'chips'], [metalMB, mats.metal, 'metal'], [plasticMB, mats.plastic, 'plastic']] as const) {
    if (mb.empty) continue;
    const mesh = new Mesh(mb.build(), mat);
    mesh.name = name;
    group.add(mesh);
  }

  // ---------------- instanced pins / LEDs ----------------
  const mkInst = (geo: BoxGeometry, mat: Mats['pins'], ms: Matrix4[], cs: Color[]) => {
    const im = new InstancedMesh(geo, mat, Math.max(1, ms.length));
    im.count = ms.length;
    ms.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceColor = new InstancedBufferAttribute(new Float32Array(Math.max(1, ms.length) * 3), 3);
    im.instanceColor.setUsage(DynamicDrawUsage);
    cs.forEach((c, i) => im.setColorAt(i, c));
    im.computeBoundingSphere();
    group.add(im);
    return im;
  };
  const gull = mkInst(new BoxGeometry(1, 1, 1), mats.pins, gullM, gullC);
  const header = mkInst(new BoxGeometry(1, 1, 1), mats.pins, headM, headC);
  const ledGeo = new BoxGeometry(0.5, 0.2, 0.3);
  const leds = new InstancedMesh(ledGeo, mats.led, Math.max(1, ledPos.length));
  ledPos.forEach((p, i) => {
    const k = ledKind[i];
    m4.compose(p, q.identity(), s.set(k === 'tp' ? 0.0001 : 1, 1, k === 'tp' ? 0.0001 : 1));
    leds.setMatrixAt(i, m4);
    leds.setColorAt(i, new Color(1, 1, 1));
  });
  if (leds.instanceColor) leds.instanceColor.setUsage(DynamicDrawUsage);
  group.add(leds);
  const haloTex = radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 128, 0.25);
  textures.push(haloTex);
  const haloGeo = new PlaneGeometry(1, 1);
  haloGeo.rotateX(-Math.PI / 2);
  const halos = new InstancedMesh(haloGeo, basicAdditive(0xffffff, haloTex, 1), Math.max(1, ledPos.length));
  ledPos.forEach((p, i) => {
    const sz = ledKind[i] === 'tp' ? 3.4 : 2.2;
    m4.compose(v.set(p.x, 0.05, p.z), q.identity(), s.set(sz, 1, sz));
    halos.setMatrixAt(i, m4);
    halos.setColorAt(i, new Color(0, 0, 0));
  });
  if (halos.instanceColor) halos.instanceColor.setUsage(DynamicDrawUsage);
  halos.renderOrder = 3;
  group.add(halos);

  box.dispose(); cyl.dispose(); cyl6.dispose(); plane.dispose();

  const byId = new Map(targets.map((t) => [t.p.target.id, t]));
  return {
    group, targets, byId, gull, gullBase: gullC.map((c) => c.clone()), header, headerBase: headC.map((c) => c.clone()),
    leds, halos, ledPos, ledKind, ledOwner, cube, boardMesh, textures,
  };
}
