// The probe buggy: a small boxy white/amber car with an oscilloscope-probe nose,
// driven by an arcade kinematic controller (accel, brake, grip/drift, body roll).

import {
  AdditiveBlending, BoxGeometry, Color, ConeGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, SphereGeometry, type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MergeBuilder } from './geo';
import type { Collider } from './layout';
import { clamp, damp, wrapAngle } from './rng';

export interface DriveInput { throttle: number; steer: number; handbrake: boolean }

export const CAR = {
  maxSpeed: 15,
  maxReverse: 6,
  accel: 24,
  brake: 42,
  drag: 1.3,
  steerRate: 2.7,
  grip: 11,
  driftGrip: 1.7,
  radius: 0.62,
  axle: 0.46,
};

export class Car {
  root = new Group();
  body = new Group();
  private wheels: Mesh[] = [];
  private tailMat: MeshBasicMaterial;
  private headMat: MeshBasicMaterial;
  private pool: Mesh;
  private disposables: { dispose(): void }[] = [];

  x = 0; z = 0; heading = 0;
  vx = 0; vz = 0; yawRate = 0;
  px = 0; pz = 0; pHeading = 0;           // previous step (interpolation)
  lift = 0;                                // antigravity hover height
  forward = 0;                             // signed forward speed
  slip = 0;                                // lateral speed
  braking = false;
  drifting = false;
  /** Seconds of "overclock" boost left (boost pads): higher top speed and acceleration. */
  boostT = 0;
  private roll = 0; private rollV = 0;
  private pitch = 0; private pitchV = 0;
  private steerVis = 0;
  private spin = 0;
  private lastVf = 0;
  private time = 0;

  constructor(poolTex: Texture) {
    const mb = new MergeBuilder();
    const white = 0xf2efe6, amber = 0xffb020, glass = 0x1a262b, dark = 0x1b1d1f, gold = 0xd4a84b;
    const rb = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 3, r);
    const chassis = rb(1.04, 0.34, 1.66, 0.1);
    mb.add(chassis, 0, 0.42, 0, white);
    const cab = rb(0.84, 0.36, 0.8, 0.1);
    mb.add(cab, 0, 0.74, -0.14, white);
    const band = rb(0.87, 0.17, 0.66, 0.06);
    mb.add(band, 0, 0.75, -0.1, glass);
    const box = new BoxGeometry(1, 1, 1);
    mb.add(box, 0, 0.31, 0.84, amber, [0, 0, 0], [1.08, 0.15, 0.14]);     // front bumper
    mb.add(box, 0, 0.31, -0.84, amber, [0, 0, 0], [1.08, 0.15, 0.14]);    // rear bumper
    mb.add(box, 0, 0.595, 0.42, amber, [0, 0, 0], [0.2, 0.012, 0.72]);   // hood stripe
    for (const sx of [-1, 1]) mb.add(box, sx * 0.525, 0.42, 0, amber, [0, 0, 0], [0.012, 0.07, 1.2]); // side stripes
    mb.add(box, 0, 0.94, -0.12, dark, [0, 0, 0], [0.56, 0.05, 0.16]);    // roof bar base
    mb.add(box, 0, 0.21, 0, dark, [0, 0, 0], [0.92, 0.1, 1.5]);           // floor pan
    // the probe: a needle sticking out of the nose
    const needle = new CylinderGeometry(0.03, 0.03, 0.62, 8);
    mb.add(needle, 0.2, 0.5, 1.05, dark, [Math.PI / 2 - 0.25, 0, 0]);
    const tip = new ConeGeometry(0.05, 0.16, 10);
    mb.add(tip, 0.2, 0.43, 1.4, gold, [Math.PI / 2 - 0.25, 0, 0]);
    const collar = new CylinderGeometry(0.06, 0.06, 0.12, 10);
    mb.add(collar, 0.2, 0.55, 0.82, amber, [Math.PI / 2 - 0.25, 0, 0]);
    // wing mirrors
    for (const sx of [-1, 1]) mb.add(box, sx * 0.5, 0.72, 0.2, white, [0, 0, 0], [0.12, 0.08, 0.06]);
    const bodyMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.05, envMapIntensity: 0.9 });
    const bodyMesh = new Mesh(mb.build(), bodyMat);
    this.body.add(bodyMesh);
    [chassis, cab, band, needle, tip, collar].forEach((g) => g.dispose());

    // lights
    this.headMat = new MeshBasicMaterial({ color: new Color(3.2, 3.0, 2.5) });
    this.tailMat = new MeshBasicMaterial({ color: new Color(1.2, 0.18, 0.12) });
    const lamp = new BoxGeometry(0.2, 0.09, 0.04);
    for (const sx of [-1, 1]) {
      const h = new Mesh(lamp, this.headMat); h.position.set(sx * 0.33, 0.46, 0.835); this.body.add(h);
      const t = new Mesh(lamp, this.tailMat); t.position.set(sx * 0.33, 0.46, -0.835); this.body.add(t);
    }
    const bar = new Mesh(new BoxGeometry(0.44, 0.05, 0.1), new MeshBasicMaterial({ color: new Color(2.2, 1.3, 0.2) }));
    bar.position.set(0, 0.985, -0.12);
    this.body.add(bar);
    this.disposables.push(bar.geometry, bar.material as MeshBasicMaterial, lamp);

    // wheels (tyre + gold hub)
    const wmb = new MergeBuilder();
    const tyre = new CylinderGeometry(0.27, 0.27, 0.22, 18);
    wmb.add(tyre, 0, 0, 0, 0x151618, [0, 0, Math.PI / 2]);
    const hub = new CylinderGeometry(0.15, 0.15, 0.235, 12);
    wmb.add(hub, 0, 0, 0, gold, [0, 0, Math.PI / 2]);
    const nut = new SphereGeometry(0.05, 8, 6);
    wmb.add(nut, 0.12, 0, 0, 0x9a9da0); wmb.add(nut, -0.12, 0, 0, 0x9a9da0);
    // tread blocks so the spin is visible
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      wmb.add(box, 0, Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0x2a2c2f, [a, 0, 0], [0.23, 0.03, 0.08]);
    }
    const wheelGeo = wmb.build();
    tyre.dispose(); hub.dispose(); nut.dispose(); box.dispose();
    const wheelMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });
    for (const [x, z] of [[-0.5, 0.56], [0.5, 0.56], [-0.5, -0.56], [0.5, -0.56]]) {
      const w = new Mesh(wheelGeo, wheelMat);
      w.position.set(x, 0.27, z);
      w.rotation.order = 'YXZ';
      this.root.add(w);
      this.wheels.push(w);
    }
    this.disposables.push(wheelGeo, wheelMat, bodyMat, this.headMat, this.tailMat);

    // headlight pool on the ground
    const poolGeo = new PlaneGeometry(2.6, 3.6);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new MeshBasicMaterial({ color: new Color(0.55, 0.5, 0.38), map: poolTex, transparent: true, depthWrite: false, blending: AdditiveBlending });
    this.pool = new Mesh(poolGeo, poolMat);
    this.pool.position.set(0, 0.03, 2.3);
    this.pool.renderOrder = 3;
    this.root.add(this.pool);
    this.disposables.push(poolGeo, poolMat);

    this.root.add(this.body);
    this.root.name = 'car';
  }

  place(x: number, z: number, heading: number) {
    this.x = this.px = x; this.z = this.pz = z;
    this.heading = this.pHeading = heading;
    this.vx = this.vz = this.yawRate = 0;
  }

  get speed() { return Math.hypot(this.vx, this.vz); }

  /** Kick from a boost pad: instant shove forward plus `sec` of raised top speed. */
  boost(sec: number) {
    this.boostT = Math.max(this.boostT, sec);
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const vf = this.vx * fx + this.vz * fz;
    const add = Math.max(0, 20 - vf);
    this.vx += fx * add; this.vz += fz * add;
  }

  /** One fixed physics step. Returns the impact speed against static colliders (0 if none). */
  step(dt: number, inp: DriveInput, colliders: Collider[], half: { x: number; z: number }): number {
    this.px = this.x; this.pz = this.z; this.pHeading = this.heading;
    this.time += dt;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rx = Math.cos(this.heading), rz = -Math.sin(this.heading);
    let vf = this.vx * fx + this.vz * fz;
    let vl = this.vx * rx + this.vz * rz;

    const t = inp.throttle;
    this.braking = false;
    this.boostT = Math.max(0, this.boostT - dt);
    const boost = Math.min(1, this.boostT / 0.4);          // fades out over the last 0.4 s
    const vmax = CAR.maxSpeed * (1 + 0.65 * boost);
    if (boost > 0 && vf > 0) vf = Math.max(vf, Math.min(vmax, vf + CAR.accel * 1.6 * dt));
    if (t > 0.01) {
      if (vf < -0.3) { vf = Math.min(0, vf + CAR.brake * dt * t); this.braking = true; }
      else vf += CAR.accel * t * dt * (1 + boost) * (1 - Math.max(0, vf) / vmax); // above vmax this slows it back down
    } else if (t < -0.01) {
      if (vf > 0.3) { vf = Math.max(0, vf + CAR.brake * dt * t); this.braking = true; }
      else vf = Math.max(-CAR.maxReverse, vf + CAR.accel * 0.6 * t * dt);
    } else {
      vf -= vf * CAR.drag * dt;
      vf -= Math.sign(vf) * Math.min(Math.abs(vf), 1.2 * dt);
    }
    if (inp.handbrake) { vf -= vf * 1.2 * dt; this.braking = true; }

    // steering (reverses when reversing), weaker at very high speed
    const sp = Math.abs(vf);
    const steerGain = Math.min(1, sp / 3.2) / (1 + sp / 28);
    let yawTarget = -inp.steer * CAR.steerRate * steerGain * Math.sign(vf || 1);
    if (inp.handbrake) yawTarget *= 1.45;
    this.yawRate += (yawTarget - this.yawRate) * damp(14, dt);
    this.heading = wrapAngle(this.heading + this.yawRate * dt);

    // grip: lateral velocity decays; handbrake / hard cornering at speed lets it slide
    let grip = CAR.grip;
    if (inp.handbrake) grip = CAR.driftGrip;
    else if (sp > 10 && Math.abs(inp.steer) > 0.6) grip = 4.5;
    vl *= Math.exp(-grip * dt);

    const nfx = Math.sin(this.heading), nfz = Math.cos(this.heading);
    const nrx = Math.cos(this.heading), nrz = -Math.sin(this.heading);
    this.vx = nfx * vf + nrx * vl;
    this.vz = nfz * vf + nrz * vl;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // collisions: two circles along the car axis vs static AABBs and the board edge
    let impact = 0;
    for (let iter = 0; iter < 2; iter++) {
      for (const k of [-1, 1]) {
        const cx = this.x + nfx * CAR.axle * k, cz = this.z + nfz * CAR.axle * k;
        for (const c of colliders) {
          const dx = cx - c.x, dz = cz - c.z;
          const hw = c.w / 2, hd = c.d / 2;
          if (Math.abs(dx) > hw + CAR.radius || Math.abs(dz) > hd + CAR.radius) continue;
          const qx = clamp(dx, -hw, hw), qz = clamp(dz, -hd, hd);
          let nx = dx - qx, nz = dz - qz;
          let dist = Math.hypot(nx, nz);
          let pen: number;
          if (dist < 1e-6) {
            // centre inside the box: push out along the shallowest axis
            const px = hw - Math.abs(dx), pz = hd - Math.abs(dz);
            if (px < pz) { nx = Math.sign(dx) || 1; nz = 0; pen = px + CAR.radius; }
            else { nx = 0; nz = Math.sign(dz) || 1; pen = pz + CAR.radius; }
            dist = 1;
          } else {
            if (dist >= CAR.radius) continue;
            pen = CAR.radius - dist;
            nx /= dist; nz /= dist;
          }
          this.x += nx * pen; this.z += nz * pen;
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            impact = Math.max(impact, -vn);
            this.vx -= 1.3 * vn * nx; this.vz -= 1.3 * vn * nz;
            this.vx *= 0.92; this.vz *= 0.92;
          }
        }
      }
    }
    const lim = { x: half.x - 0.9, z: half.z - 0.9 };
    if (Math.abs(this.x) > lim.x) {
      impact = Math.max(impact, Math.abs(this.vx));
      this.x = Math.sign(this.x) * lim.x; this.vx *= -0.3;
    }
    if (Math.abs(this.z) > lim.z) {
      impact = Math.max(impact, Math.abs(this.vz));
      this.z = Math.sign(this.z) * lim.z; this.vz *= -0.3;
    }

    // telemetry
    this.forward = this.vx * nfx + this.vz * nfz;
    this.slip = this.vx * nrx + this.vz * nrz;
    this.drifting = Math.abs(this.slip) > 2.2 && this.speed > 4;

    // visual springs: roll from lateral accel, pitch from longitudinal accel
    const aLong = (this.forward - this.lastVf) / dt;
    this.lastVf = this.forward;
    const aLat = this.forward * this.yawRate;
    const rollT = clamp(aLat * 0.011, -0.11, 0.11);
    const pitchT = clamp(-aLong * 0.0035, -0.06, 0.06);
    this.rollV += ((rollT - this.roll) * 160 - this.rollV * 14) * dt;
    this.roll += this.rollV * dt;
    this.pitchV += ((pitchT - this.pitch) * 160 - this.pitchV * 14) * dt;
    this.pitch += this.pitchV * dt;
    this.steerVis += (inp.steer * 0.45 - this.steerVis) * damp(12, dt);
    this.spin += (this.forward * dt) / 0.27;
    return impact;
  }

  /** Update meshes (alpha = interpolation between the previous and current fixed step). */
  sync(alpha: number, time: number) {
    const x = this.px + (this.x - this.px) * alpha;
    const z = this.pz + (this.z - this.pz) * alpha;
    const h = this.pHeading + wrapAngle(this.heading - this.pHeading) * alpha;
    const bob = this.lift > 0.01 ? Math.sin(time * 2.2) * 0.12 * Math.min(1, this.lift) : 0;
    this.root.position.set(x, this.lift + bob, z);
    this.root.rotation.y = h;
    // idle shimmy when the motor is on but parked
    const idle = this.speed < 0.2 ? Math.sin(time * 38) * 0.002 : 0;
    this.body.rotation.set(this.pitch + idle, 0, this.roll + (this.lift > 0.01 ? Math.sin(time * 1.3) * 0.08 * this.lift : 0));
    this.body.position.y = idle * 2;
    this.wheels.forEach((w, i) => {
      // local +x is the car's LEFT (it faces +z), so a right turn (steer > 0) yaws the wheels negative
      w.rotation.y = i < 2 ? -this.steerVis : 0;
      w.rotation.x = this.spin;
    });
    const b = this.braking ? 3.2 : 1.1;
    this.tailMat.color.setRGB(1.2 * b, 0.16 * b, 0.1 * b);
  }

  setHeadlights(on: number) {
    (this.pool.material as MeshBasicMaterial).opacity = on;
    this.headMat.color.setRGB(3.2 * on + 0.4, 3.0 * on + 0.38, 2.5 * on + 0.3);
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
  }
}
