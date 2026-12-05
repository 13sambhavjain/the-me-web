// cannon-es world: static board + chips, a kinematic body for the car, and ~50 dynamic passives
// (electrolytic cans, resistors, DIP "crates", box caps, crystals) that tumble when hit.
// Fixed 60 Hz steps (driven by index.ts) with render interpolation; bodies start asleep.

import {
  BoxGeometry, Color, CylinderGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, Object3D, Quaternion, SphereGeometry, Vector3,
  type BufferGeometry, type Material,
} from 'three';
import { compound } from './geo';
import type { Layout, PassiveKind } from './layout';

type CannonLib = typeof import('cannon-es');
type Body = import('cannon-es').Body;
type World = import('cannon-es').World;

interface Item {
  body: Body;
  kind: PassiveKind;
  slot: number;
  home: { x: number; y: number; z: number; rot: number };
  prevP: Vector3;
  prevQ: Quaternion;
  shadow: number;
}

const DIMS: Record<PassiveKind, { half: [number, number, number]; mass: number; cyl?: number }> = {
  ecap: { half: [0.42, 0.48, 0.42], mass: 0.45, cyl: 0.42 },
  res: { half: [0.82, 0.19, 0.19], mass: 0.18 },
  dip: { half: [0.52, 0.24, 0.36], mass: 0.32 },
  boxcap: { half: [0.43, 0.32, 0.22], mass: 0.25 },
  xtal: { half: [0.48, 0.38, 0.17], mass: 0.22 },
};

function passiveGeometry(kind: PassiveKind): BufferGeometry {
  const box = () => new BoxGeometry(1, 1, 1);
  const cyl = (seg = 16) => new CylinderGeometry(1, 1, 1, seg);
  switch (kind) {
    case 'ecap': return compound([
      [cyl(), [0, 0, 0], 0x1a2b4d, undefined, [0.42, 0.9, 0.42]],
      [cyl(), [0, 0.46, 0], 0xc9cdd2, undefined, [0.39, 0.04, 0.39]],
      [box(), [0, 0.465, 0], 0x6c7176, undefined, [0.5, 0.02, 0.05]],
      [box(), [0, 0.465, 0], 0x6c7176, [0, Math.PI / 2, 0], [0.5, 0.02, 0.05]],
      [box(), [-0.4, 0, 0], 0xd6d8cf, undefined, [0.06, 0.82, 0.3]],
      [cyl(), [0, -0.46, 0], 0x202224, undefined, [0.4, 0.04, 0.4]],
    ]);
    case 'res': {
      const parts: Parameters<typeof compound>[0] = [
        [cyl(), [0, 0, 0], 0xd8c39a, [0, 0, Math.PI / 2], [0.17, 0.82, 0.17]],
        [new SphereGeometry(1, 12, 8), [-0.36, 0, 0], 0xd8c39a, undefined, [0.16, 0.19, 0.19]],
        [new SphereGeometry(1, 12, 8), [0.36, 0, 0], 0xd8c39a, undefined, [0.16, 0.19, 0.19]],
        [cyl(8), [-0.62, 0, 0], 0xb9bdc1, [0, 0, Math.PI / 2], [0.03, 0.4, 0.03]],
        [cyl(8), [0.62, 0, 0], 0xb9bdc1, [0, 0, Math.PI / 2], [0.03, 0.4, 0.03]],
      ];
      [[-0.3, 0x6b3b1e], [-0.14, 0x111111], [0.02, 0xe07020], [0.3, 0xc9a24a]].forEach(([x, c]) =>
        parts.push([cyl(), [x, 0, 0], c, [0, 0, Math.PI / 2], [0.19, 0.07, 0.19]]));
      return compound(parts);
    }
    case 'dip': {
      const parts: Parameters<typeof compound>[0] = [
        [box(), [0, 0.05, 0], 0x161718, undefined, [1.0, 0.3, 0.6]],
        [cyl(10), [-0.38, 0.2, -0.14], 0x2a2c2e, undefined, [0.06, 0.02, 0.06]],
      ];
      for (let i = 0; i < 4; i++) for (const sz of [-1, 1]) {
        parts.push([box(), [-0.36 + i * 0.24, -0.08, sz * 0.33], 0xbfc3c7, undefined, [0.08, 0.3, 0.05]]);
      }
      return compound(parts);
    }
    case 'boxcap': return compound([
      [box(), [0, 0, 0], 0xffb020, undefined, [0.84, 0.62, 0.42]],
      [box(), [0, 0.312, 0], 0xf1a312, undefined, [0.7, 0.01, 0.3]],
      [box(), [-0.2, -0.33, 0], 0xb9bdc1, undefined, [0.05, 0.06, 0.05]],
      [box(), [0.2, -0.33, 0], 0xb9bdc1, undefined, [0.05, 0.06, 0.05]],
    ]);
    case 'xtal': return compound([
      [box(), [0, 0, 0], 0xc8ccd1, undefined, [0.9, 0.7, 0.3]],
      [cyl(), [-0.32, 0, 0], 0xc8ccd1, [Math.PI / 2, 0, 0], [0.13, 0.3, 0.13]],
      [box(), [0, -0.34, 0], 0x2a2c2e, undefined, [0.96, 0.06, 0.34]],
    ]);
  }
}

export class Physics {
  lib!: CannonLib;
  world!: World;
  carBody!: Body;
  items: Item[] = [];
  meshes = new Map<PassiveKind, InstancedMesh>();
  floating = 0;              // antigravity timer (s)
  onHit: (speed: number) => void = () => {};
  private tmpM = new Matrix4();
  private tmpQ = new Quaternion();
  private tmpP = new Vector3();
  private one = new Vector3(1, 1, 1);
  private lastHit = 0;
  private time = 0;

  static async create(L: Layout, material: Material, metalMaterial: Material): Promise<Physics> {
    const p = new Physics();
    p.lib = await import('cannon-es');
    p.init(L, material, metalMaterial);
    return p;
  }

  private init(L: Layout, material: Material, metalMaterial: Material) {
    const C = this.lib;
    const world = new C.World({ gravity: new C.Vec3(0, -22, 0), allowSleep: true });
    // Naive (all pairs) on purpose: cannon-es' SAPBroadphase sorts by AABB but early-exits on bounding
    // radius, so it skipped car↔part pairs and the car drove straight through sleeping parts.
    // ~140 bodies → ~0.2 ms per step, and it is always correct.
    world.broadphase = new C.NaiveBroadphase();
    world.broadphase.setWorld(world);
    (world.solver as InstanceType<CannonLib['GSSolver']>).iterations = 8;
    world.defaultContactMaterial.friction = 0.38;
    world.defaultContactMaterial.restitution = 0.12;
    world.defaultContactMaterial.contactEquationStiffness = 5e6;
    world.defaultContactMaterial.contactEquationRelaxation = 4;
    this.world = world;

    // static board slab + raised parts
    const ground = new C.Body({ type: C.Body.STATIC, shape: new C.Box(new C.Vec3(L.half.x, 0.8, L.half.z)) });
    ground.position.set(0, -0.8, 0);
    world.addBody(ground);
    for (const c of L.colliders) {
      const b = new C.Body({ type: C.Body.STATIC, shape: new C.Box(new C.Vec3(c.w / 2, c.h / 2, c.d / 2)) });
      b.position.set(c.x, c.h / 2, c.z);
      world.addBody(b);
    }

    // kinematic car
    const car = new C.Body({ type: C.Body.KINEMATIC, mass: 0, shape: new C.Box(new C.Vec3(0.54, 0.38, 0.9)) });
    car.allowSleep = false;
    car.position.set(L.spawn.x, 0.42, L.spawn.z);
    world.addBody(car);
    this.carBody = car;
    car.addEventListener('collide', (e: { contact: { getImpactVelocityAlongNormal(): number } }) => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (this.time - this.lastHit > 0.08 && v > 1.5) { this.lastHit = this.time; this.onHit(v); }
    });

    // passives
    const counts = new Map<PassiveKind, number>();
    for (const s of L.passives) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
    counts.forEach((n, kind) => {
      const im = new InstancedMesh(passiveGeometry(kind), kind === 'xtal' ? metalMaterial : material, n);
      im.instanceMatrix.setUsage(DynamicDrawUsage);
      im.frustumCulled = false;
      im.name = `passive-${kind}`;
      this.meshes.set(kind, im);
    });
    const slotCount = new Map<PassiveKind, number>();
    let shadowIdx = 1; // 0 = car
    for (const s of L.passives) {
      const d = DIMS[s.kind];
      const shape = d.cyl ? new C.Cylinder(d.cyl, d.cyl, d.half[1] * 2, 12) : new C.Box(new C.Vec3(...d.half));
      const y = (s.y ?? 0) + d.half[1] + 0.005;
      const body = new C.Body({ mass: d.mass, shape, linearDamping: 0.12, angularDamping: 0.18 });
      body.allowSleep = true;
      body.sleepSpeedLimit = 0.15;
      body.sleepTimeLimit = 0.45;
      body.position.set(s.x, y, s.z);
      body.quaternion.setFromEuler(0, s.rot, 0);
      world.addBody(body);
      body.sleep();
      const slot = slotCount.get(s.kind) ?? 0;
      slotCount.set(s.kind, slot + 1);
      const item: Item = {
        body, kind: s.kind, slot, home: { x: s.x, y, z: s.z, rot: s.rot },
        prevP: new Vector3(s.x, y, s.z), prevQ: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), s.rot), shadow: shadowIdx++,
      };
      this.items.push(item);
      const im = this.meshes.get(s.kind)!;
      im.setMatrixAt(slot, this.tmpM.compose(item.prevP, item.prevQ, this.one));
      const tint = 0.82 + ((slot * 37) % 19) / 100;
      im.setColorAt(slot, new Color(tint, tint, tint));
    }
    this.meshes.forEach((im) => { im.instanceMatrix.needsUpdate = true; });
  }

  /** Move the kinematic car body from its previous to its current pose over one step. */
  setCar(px: number, pz: number, x: number, z: number, heading: number, yawRate: number, lift: number, h: number) {
    const b = this.carBody;
    b.position.set(px, 0.42 + lift, pz);
    b.velocity.set((x - px) / h, 0, (z - pz) / h);
    b.quaternion.setFromEuler(0, heading, 0);
    b.angularVelocity.set(0, yawRate, 0);
  }

  step(h: number) {
    this.time += h;
    for (const it of this.items) {
      const p = it.body.position, q = it.body.quaternion;
      it.prevP.set(p.x, p.y, p.z);
      it.prevQ.set(q.x, q.y, q.z, q.w);
    }
    if (this.floating > 0) {
      this.floating -= h;
      const rising = this.floating > 3.6;
      this.world.gravity.set(0, rising ? 3.2 : 0.0, 0);
      if (this.floating <= 0) {
        this.world.gravity.set(0, -22, 0);
        for (const it of this.items) { it.body.linearDamping = 0.12; it.body.angularDamping = 0.18; }
      }
    }
    this.world.step(h);
    for (const it of this.items) {
      if (it.body.position.y < -14) this.reset(it);
    }
  }

  private reset(it: Item) {
    const b = it.body;
    b.position.set(it.home.x, it.home.y + 3, it.home.z);
    b.velocity.set(0, 0, 0);
    b.angularVelocity.set(0, 0, 0);
    b.quaternion.setFromEuler(0, it.home.rot, 0);
    b.wakeUp();
  }

  antigravity() {
    this.floating = 5;
    for (const it of this.items) {
      const b = it.body;
      b.wakeUp();
      b.linearDamping = 0.55;
      b.angularDamping = 0.3;
      b.velocity.set((Math.random() - 0.5) * 0.6, 1.2 + Math.random() * 2.2, (Math.random() - 0.5) * 0.6);
      b.angularVelocity.set((Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 2.5);
    }
  }

  /** Write interpolated transforms into the instanced meshes + blob shadows. */
  sync(alpha: number, shadows: InstancedMesh | null) {
    const dirty = new Set<InstancedMesh>();
    const sm = this.tmpM;
    for (const it of this.items) {
      const b = it.body;
      if (b.sleepState === 2 /* SLEEPING */ && it.prevP.y === b.position.y && this.floating <= 0) continue;
      const im = this.meshes.get(it.kind)!;
      this.tmpP.set(b.position.x, b.position.y, b.position.z).lerp(it.prevP, 1 - alpha);
      this.tmpQ.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      this.tmpQ.slerp(it.prevQ, 1 - alpha);
      im.setMatrixAt(it.slot, sm.compose(this.tmpP, this.tmpQ, this.one));
      dirty.add(im);
      if (shadows) {
        const hgt = Math.max(0, this.tmpP.y - DIMS[it.kind].half[1]);
        const k = Math.max(0.001, 1 - hgt / 5);
        const size = (DIMS[it.kind].cyl ? 1.5 : 1.7) * k;
        sm.makeScale(size, 1, size).setPosition(this.tmpP.x, 0.025, this.tmpP.z);
        shadows.setMatrixAt(it.shadow, sm);
        shadows.instanceMatrix.needsUpdate = true;
      }
    }
    dirty.forEach((im) => { im.instanceMatrix.needsUpdate = true; });
  }

  /** Initial shadow placement for every passive. */
  initShadows(shadows: InstancedMesh) {
    for (const it of this.items) {
      const p = it.body.position;
      const size = DIMS[it.kind].cyl ? 1.5 : 1.7;
      shadows.setMatrixAt(it.shadow, this.tmpM.makeScale(size, 1, size).setPosition(p.x, 0.025, p.z));
    }
    shadows.instanceMatrix.needsUpdate = true;
  }

  get shadowCount() { return this.items.length + 1; }

  addTo(parent: Object3D) { this.meshes.forEach((m) => parent.add(m)); }

  dispose() {
    this.meshes.forEach((m) => { m.geometry.dispose(); m.dispose(); });
    for (const b of [...this.world.bodies]) this.world.removeBody(b);
  }
}
