// Silkscreen as vector geometry + atlas text (instead of pixels in the board texture), so outlines,
// reference designators, the ruler and the owner print stay sharp at any zoom and pixel ratio.
// drawBoardTexture() describes the silkscreen through the SilkPainter calls; this collects them into
// two flat meshes (normal + faint ink) and text quads that share build.ts' label atlas.

import { BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshStandardMaterial, type Texture } from 'three';
import { FlatBuilder } from './geo';
import type { Rect } from './layout';
import { MONO, PAL } from './palette';
import type { Cell, LabelReq, SilkPainter, SilkTextOpts } from './textures';

const Y_LINE = 0.006;   // just above the board top; roads sit at ~0.012+
const Y_TEXT = 0.008;
const PAD = 0.08;        // atlas padding around each text run (board units)

interface TextRun { s: string; x: number; z: number; size: number; opts: SilkTextOpts; w: number; h: number }

export class SilkCollector implements SilkPainter {
  private ink = new FlatBuilder();
  private faint = new FlatBuilder();
  private runs: TextRun[] = [];
  private measure: CanvasRenderingContext2D;

  constructor() {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) throw new Error('2d canvas unavailable');
    this.measure = ctx;
  }

  private fb(dim?: boolean) { return dim ? this.faint : this.ink; }

  line(ax: number, az: number, bx: number, bz: number, w: number, dim?: boolean) {
    this.fb(dim).segment(ax, az, bx, bz, w, Y_LINE);
  }

  path(pts: [number, number][], w: number, dim?: boolean) {
    // extend each segment by w/2 at interior joints → square corners like a mitred canvas stroke
    for (let i = 0; i < pts.length - 1; i++) {
      let [ax, az] = pts[i];
      let [bx, bz] = pts[i + 1];
      const l = Math.hypot(bx - ax, bz - az) || 1;
      const ux = (bx - ax) / l, uz = (bz - az) / l;
      if (i > 0) { ax -= ux * w / 2; az -= uz * w / 2; }
      if (i < pts.length - 2) { bx += ux * w / 2; bz += uz * w / 2; }
      this.fb(dim).segment(ax, az, bx, bz, w, Y_LINE);
    }
  }

  rect(r: Rect, w: number, dim?: boolean) {
    const x0 = r.x - r.w / 2, x1 = r.x + r.w / 2, z0 = r.z - r.d / 2, z1 = r.z + r.d / 2, h = w / 2;
    const fb = this.fb(dim);
    fb.segment(x0 - h, z0, x1 + h, z0, w, Y_LINE);
    fb.segment(x0 - h, z1, x1 + h, z1, w, Y_LINE);
    fb.segment(x0, z0 + h, x0, z1 - h, w, Y_LINE);
    fb.segment(x1, z0 + h, x1, z1 - h, w, Y_LINE);
  }

  circle(x: number, z: number, r: number, w: number, dim?: boolean) {
    this.fb(dim).ring(x, z, r - w / 2, r + w / 2, Y_LINE, Math.max(24, Math.round(r * 28)));
  }

  dot(x: number, z: number, r: number) { this.ink.disc(x, z, r, Y_LINE, 20); }

  text(s: string, x: number, z: number, size: number, opts: SilkTextOpts = {}) {
    const ref = 100;
    this.measure.font = `${opts.weight ?? 500} ${size * ref}px ${MONO}`;
    const w = this.measure.measureText(s).width / ref;
    this.runs.push({ s, x, z, size, opts, w, h: size * 1.5 });
  }

  /** Atlas requests for every text run (add them to the shared label atlas). */
  labelReqs(): LabelReq[] {
    return this.runs.map((r) => ({
      w: r.w + PAD * 2,
      d: r.h,
      draw: (ctx, _W, H, ppu) => {
        ctx.font = `${r.opts.weight ?? 500} ${r.size * ppu}px ${MONO}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = `rgba(237,234,224,${r.opts.alpha ?? 0.86})`;
        ctx.fillText(r.s, PAD * ppu, H / 2);
      },
    }));
  }

  /** Line meshes (ink colours pre-mixed over the black mask, so they can be opaque) + text quads. */
  build(atlas: Texture, cells: Cell[]): Mesh[] {
    const mask = new Color('#111914');
    const silk = new Color(PAL.silk);
    const lineMat = (alpha: number) => new MeshStandardMaterial({
      color: mask.clone().lerp(silk, alpha), roughness: 0.62, metalness: 0, envMapIntensity: 0.55,
    });
    const meshes: Mesh[] = [];
    if (this.ink.count) meshes.push(new Mesh(this.ink.build(), lineMat(0.86)));
    if (this.faint.count) meshes.push(new Mesh(this.faint.build(), lineMat(0.42)));

    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    this.runs.forEach((r, i) => {
      const c = cells[i];
      if (!c || c.u1 <= c.u0) return;
      const full = r.w + PAD * 2;
      const align = r.opts.align ?? 'left';
      const u0 = align === 'left' ? -PAD : align === 'center' ? -full / 2 : -(r.w + PAD);
      const u1 = u0 + full;
      const cos = Math.cos(r.opts.rot ?? 0), sin = Math.sin(r.opts.rot ?? 0);
      // canvas-style rotation (y down = +z): local (u, v) → world (x + u cos − v sin, z + u sin + v cos)
      const corner = (u: number, v: number, tu: number, tv: number) => {
        pos.push(r.x + u * cos - v * sin, Y_TEXT, r.z + u * sin + v * cos);
        uv.push(tu, tv);
      };
      const base = pos.length / 3;
      corner(u0, -r.h / 2, c.u0, c.v1);
      corner(u1, -r.h / 2, c.u1, c.v1);
      corner(u1, r.h / 2, c.u1, c.v0);
      corner(u0, r.h / 2, c.u0, c.v0);
      idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    });
    if (idx.length) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
      const n = new Float32Array(pos.length);
      for (let i = 1; i < n.length; i += 3) n[i] = 1;
      g.setAttribute('normal', new BufferAttribute(n, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      const mat = new MeshStandardMaterial({ map: atlas, transparent: true, depthWrite: false, roughness: 0.62, metalness: 0, side: DoubleSide });
      const m = new Mesh(g, mat);
      m.renderOrder = 1;
      meshes.push(m);
    }
    meshes.forEach((m) => { m.name = 'silkscreen'; });
    return meshes;
  }
}
