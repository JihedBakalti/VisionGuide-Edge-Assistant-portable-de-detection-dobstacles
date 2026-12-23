import * as THREE from 'three';
import { Building, LAYER_CEILING, LAYER_HELPER } from './building';
import { Pose, castRay } from './geometry';
import { Person } from './people';
import { rng } from './geometry';

export const START_Z = -0.2, CHEST = 1.28, PITCH = -0.38, FOV = 62;

/** The visually impaired user: avatar, white cane, chest unit, camera frustum and sonar cone. */
export class Walker {
  x = 0; z = START_Z; yaw = 0;
  readonly body: Person;
  readonly gear = new THREE.Group();
  private cane = new THREE.Group();
  private frustum: THREE.LineSegments;
  private cone: THREE.Mesh;
  private led: THREE.Mesh;
  private walked = 0; private speed = 0;
  /** Extra camera pitch when the unit has slipped on the chest. */
  slip = 0;

  constructor(readonly world: Building) {
    this.body = new Person(rng(5), { height: 1.76, top: 0xc9d2cf, legs: 0x2a3138, skin: 0xd9a47a, hair: 0x2b1d14, bag: false });
    this.body.body.enabled = false;
    const root = this.body.root; root.add(this.gear);
    const strap = new THREE.MeshStandardMaterial({ color: 0x23282b, roughness: 0.9 });
    for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.42, 0.012), strap); m.position.set(s * 0.09, 1.3, -0.128); m.rotation.z = s * 0.12; this.gear.add(m); }
    const unit = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.085, 0.045), new THREE.MeshStandardMaterial({ color: 0x14353a, roughness: 0.4 })); unit.position.set(0, 1.27, -0.15); this.gear.add(unit);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.02, 20), new THREE.MeshStandardMaterial({ color: 0x07090a, roughness: 0.1 })); lens.rotation.x = Math.PI / 2; lens.position.set(0, 1.29, -0.178); this.gear.add(lens);
    for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.02, 20), new THREE.MeshStandardMaterial({ color: 0xb9bfc2, roughness: 0.3, metalness: 0.6 })); e.rotation.x = Math.PI / 2; e.position.set(s * 0.032, 1.255, -0.178); this.gear.add(e); }
    this.led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), new THREE.MeshBasicMaterial({ color: 0x3a4245 })); this.led.position.set(0, 1.95, 0); this.gear.add(this.led);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.007, 1.18, 10), new THREE.MeshStandardMaterial({ color: 0xf6f6f2, roughness: 0.4 })); shaft.position.y = -0.59; shaft.castShadow = true;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.012, 0.2, 10), new THREE.MeshStandardMaterial({ color: 0xc4372b })); tip.position.y = -1.1;
    this.cane.add(shaft, tip); this.cane.position.set(0.255, 0.94, -0.37); root.add(this.cane);
    world.scene.add(root);
    root.traverse((o) => { o.layers.set(LAYER_HELPER); });

    const k = Math.tan((FOV * Math.PI) / 360) * 2.3, pts: number[] = [], c = [[-k, -k], [k, -k], [k, k], [-k, k]];
    c.forEach(([a, b], i) => { const [d, e] = c[(i + 1) % 4]; pts.push(0, 0, 0, a, b, -2.3, a, b, -2.3, d, e, -2.3); });
    this.frustum = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)), new THREE.LineBasicMaterial({ color: 0x2f7f86, transparent: true, opacity: 0.75 }));
    const g = new THREE.ConeGeometry(Math.tan(0.262), 1, 28, 1, true); g.translate(0, -0.5, 0); g.rotateX(Math.PI / 2);
    this.cone = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2f7f86, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }));
    for (const o of [this.frustum, this.cone]) { o.layers.set(LAYER_HELPER); world.scene.add(o); }
  }

  camera(): Pose {
    const bob = Math.sin(this.walked * 8.4) * 0.012 * Math.min(1, this.speed), sway = Math.sin(this.walked * 4.2) * 0.02 * Math.min(1, this.speed);
    return { x: this.x - Math.sin(this.yaw) * 0.18, y: CHEST + bob, z: this.z - Math.cos(this.yaw) * 0.18, floorY: 0, yaw: this.yaw + sway * 0.6, pitch: PITCH + this.slip, roll: sway * 0.5, fov: FOV };
  }

  /** Clear distance straight ahead at knee, waist and chest height (m). */
  clearance(): number {
    let d = 9;
    for (const y of [0.25, 0.6, 1.1, 1.6]) for (const s of [-0.18, 0, 0.18]) {
      const h = castRay(this.x + Math.cos(this.yaw) * s, y, this.z - Math.sin(this.yaw) * s, -Math.sin(this.yaw), 0, -Math.cos(this.yaw), this.world.colliders, 9);
      if (h) d = Math.min(d, h.t);
    }
    // a hole in the floor is an obstacle too
    for (let f = 0.1; f < Math.min(d, 3); f += 0.1) {
      const h = castRay(this.x - Math.sin(this.yaw) * f, 0.5, this.z - Math.cos(this.yaw) * f, 0, -1, 0, this.world.colliders, 5);
      if (!h || h.t > 0.6) { d = Math.min(d, f); break; }
    }
    return d;
  }

  /** Move forward/sideways with collision; returns the distance really covered. */
  move(forward: number, side: number, turn: number, dt: number): number {
    this.yaw += turn * dt;
    let step = forward * dt;
    if (step > 0) step = Math.min(step, Math.max(0, this.clearance() - 0.28));
    const back = step < 0 ? castRay(this.x, 1, this.z, Math.sin(this.yaw), 0, Math.cos(this.yaw), this.world.colliders, 0.4) : null; if (back) step = 0;
    this.x += -Math.sin(this.yaw) * step; this.z += -Math.cos(this.yaw) * step;
    if (side) {
      const s = Math.sign(side), h = castRay(this.x, 1, this.z, Math.cos(this.yaw) * s, 0, -Math.sin(this.yaw) * s, this.world.colliders, 0.34);
      if (!h) { this.x += Math.cos(this.yaw) * side * dt; this.z -= Math.sin(this.yaw) * side * dt; }
    }
    this.speed = Math.abs(step) / Math.max(dt, 1e-4); this.walked += Math.abs(step);
    return Math.abs(step);
  }

  sync(dt: number, distanceCm: number, color: number): void {
    this.body.place(this.x, this.z, this.yaw); this.body.stride(this.speed * dt, Math.min(1, this.speed * 1.6));
    this.body.hold(0.7); this.cane.rotation.set(0.66, 0, Math.sin(this.walked * 4.2) * 0.3, 'YXZ');
    const c = this.camera();
    this.frustum.position.set(c.x, c.y, c.z); this.frustum.rotation.set(c.pitch, c.yaw, c.roll, 'YXZ');
    this.cone.position.set(c.x, c.y - 0.03, c.z); this.cone.rotation.set(0, c.yaw, 0); this.cone.scale.setScalar(Math.max(0.05, (distanceCm || 400) / 100));
    for (const m of [this.frustum.material, this.cone.material, this.led.material] as THREE.MeshBasicMaterial[]) m.color.setHex(color);
  }
  helpers(on: boolean): void { this.frustum.visible = this.cone.visible = on; }
}
export { LAYER_CEILING };
