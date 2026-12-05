// Geometry builders: everything static is merged per material to keep draw calls low.

import { BufferAttribute, BufferGeometry, Color, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Flat (y-up) triangles: traces, pads, rings. One merged geometry → one draw call. */
export class FlatBuilder {
  private pos: number[] = [];

  tri(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, y: number) {
    // ensure the face normal points up (+y)
    const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (cross > 0) this.pos.push(ax, y, az, cx, y, cz, bx, y, bz);
    else this.pos.push(ax, y, az, bx, y, bz, cx, y, cz);
  }

  quad(x0: number, z0: number, x1: number, z1: number, x2: number, z2: number, x3: number, z3: number, y: number) {
    this.tri(x0, z0, x1, z1, x2, z2, y);
    this.tri(x0, z0, x2, z2, x3, z3, y);
  }

  rect(cx: number, cz: number, w: number, d: number, y: number, rot = 0) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const hw = w / 2, hd = d / 2;
    const p = (lx: number, lz: number): [number, number] => [cx + lx * c - lz * s, cz + lx * s + lz * c];
    const [a, b, e, f] = [p(-hw, -hd), p(hw, -hd), p(hw, hd), p(-hw, hd)];
    this.quad(a[0], a[1], b[0], b[1], e[0], e[1], f[0], f[1], y);
  }

  /** Rectangle with rounded corners (fan from centre). */
  roundRect(cx: number, cz: number, w: number, d: number, r: number, y: number, seg = 4) {
    r = Math.min(r, w / 2, d / 2);
    const pts: [number, number][] = [];
    const corners: [number, number, number][] = [
      [cx + w / 2 - r, cz - d / 2 + r, -Math.PI / 2], [cx + w / 2 - r, cz + d / 2 - r, 0],
      [cx - w / 2 + r, cz + d / 2 - r, Math.PI / 2], [cx - w / 2 + r, cz - d / 2 + r, Math.PI],
    ];
    for (const [x, z, a0] of corners) for (let i = 0; i <= seg; i++) {
      const a = a0 + (Math.PI / 2) * (i / seg);
      pts.push([x + r * Math.cos(a), z + r * Math.sin(a)]);
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      this.tri(cx, cz, a[0], a[1], b[0], b[1], y);
    }
  }

  disc(cx: number, cz: number, r: number, y: number, seg = 14) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      this.tri(cx, cz, cx + Math.cos(a0) * r, cz + Math.sin(a0) * r, cx + Math.cos(a1) * r, cz + Math.sin(a1) * r, y);
    }
  }

  ring(cx: number, cz: number, r0: number, r1: number, y: number, seg = 16) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      this.quad(cx + c0 * r0, cz + s0 * r0, cx + c0 * r1, cz + s0 * r1, cx + c1 * r1, cz + s1 * r1, cx + c1 * r0, cz + s1 * r0, y);
    }
  }

  /** Thick line segment (no caps). */
  segment(ax: number, az: number, bx: number, bz: number, width: number, y: number) {
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1e-6) return;
    const nx = (-(bz - az) / l) * (width / 2), nz = ((bx - ax) / l) * (width / 2);
    this.quad(ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz, y);
  }

  /** Polyline with round joins (discs at vertices). */
  polyline(pts: { x: number; z: number }[], width: number, y: number, closed = false) {
    const n = pts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      this.segment(a.x, a.z, b.x, b.z, width, y);
    }
    for (const p of pts) this.disc(p.x, p.z, width / 2, y, 16);
  }

  get count() { return this.pos.length / 9; }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    const pos = new Float32Array(this.pos);
    const n = pos.length / 3;
    const nor = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      nor[i * 3 + 1] = 1;
      uv[i * 2] = pos[i * 3] * 0.25;
      uv[i * 2 + 1] = pos[i * 3 + 2] * 0.25;
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(nor, 3));
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.computeBoundingSphere();
    return g;
  }
}

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _v = new Vector3();
const _s = new Vector3();

/** Collects transformed, vertex-coloured copies of primitive geometries and merges them. */
export class MergeBuilder {
  private parts: BufferGeometry[] = [];

  add(geo: BufferGeometry, x: number, y: number, z: number, color: Color | number | string,
    rot: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1]) {
    _e.set(rot[0], rot[1], rot[2]);
    _q.setFromEuler(_e);
    _m.compose(_v.set(x, y, z), _q, _s.set(scale[0], scale[1], scale[2]));
    this.addMatrix(geo, _m, color);
  }

  addMatrix(geo: BufferGeometry, m: Matrix4, color: Color | number | string) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(m);
    const c = color instanceof Color ? color : new Color(color);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.morphAttributes = {};
    g.clearGroups();
    this.parts.push(g);
    if (g !== geo && geo.index) { /* toNonIndexed created a fresh geometry */ }
  }

  get empty() { return this.parts.length === 0; }

  build(): BufferGeometry {
    const g = this.parts.length ? mergeGeometries(this.parts, false) : new BufferGeometry();
    this.parts.forEach((p) => p.dispose());
    this.parts = [];
    if (!g) throw new Error('merge failed');
    g.computeBoundingSphere();
    return g;
  }
}

/** Merge a list of (geometry, matrix, colour) into one vertex-coloured geometry (for instancing templates). */
export function compound(parts: [BufferGeometry, [number, number, number], number | string, [number, number, number]?, [number, number, number]?][]): BufferGeometry {
  const mb = new MergeBuilder();
  for (const [g, p, c, r, s] of parts) mb.add(g, p[0], p[1], p[2], c, r ?? [0, 0, 0], s ?? [1, 1, 1]);
  const out = mb.build();
  for (const [g] of parts) g.dispose();
  return out;
}
