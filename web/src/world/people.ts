import * as THREE from 'three';
import { Collider, collider } from './geometry';
import { Kit, Rnd, pick, span } from './kit';

const SKIN = [0xf1c9a5, 0xd9a47a, 0xb97e55, 0x8d5a3b, 0x5e3a26];
const std = (color: THREE.ColorRepresentation, roughness = 0.85) => new THREE.MeshStandardMaterial({ color, roughness });

/** Articulated low-poly person: visible mesh + one box collider that follows it. */
export class Person {
  readonly root = new THREE.Group();
  readonly body: Collider;
  private legs: THREE.Group[] = [];
  private arms: THREE.Group[] = [];
  private phase = 0;
  readonly height: number;

  constructor(r: Rnd, opts: { height?: number; top?: THREE.ColorRepresentation; legs?: THREE.ColorRepresentation; skin?: number; hair?: THREE.ColorRepresentation; bag?: boolean } = {}) {
    const H = (this.height = opts.height ?? span(r, 1.52, 1.92)), k = H / 1.75;
    const col = (l0: number, l1: number) => new THREE.Color().setHSL(r(), span(r, 0, 0.6), span(r, l0, l1));
    const skin = std(opts.skin ?? pick(r, SKIN), 0.6), top = std(opts.top ?? col(0.08, 0.75)), leg = std(opts.legs ?? col(0.05, 0.45));
    const hair = std(opts.hair ?? pick(r, [0x17110d, 0x2e1d12, 0x4a2f1b, 0x7c5a36, 0x9a9a9a]), 0.95), shoe = std(pick(r, [0x15151a, 0x2a2320, 0xe4e4e0]));
    const cap = (R: number, L: number, m: THREE.Material, p: THREE.Object3D, x: number, y: number, z: number, sx = 1, sz = 1) => {
      const q = new THREE.Mesh(new THREE.CapsuleGeometry(R, L, 6, 14), m);
      q.position.set(x, y, z); q.scale.set(sx, 1, sz); q.castShadow = q.receiveShadow = true; p.add(q); return q;
    };
    const bulk = span(r, 0.92, 1.16), sleeve = r() < 0.5 ? top : skin;
    cap(0.155 * bulk, 0.3, top, this.root, 0, 1.2, 0, 1.14, 0.76);
    cap(0.14 * bulk, 0.08, leg, this.root, 0, 0.94, 0, 1.12, 0.82);
    cap(0.05, 0.08, skin, this.root, 0, 1.47, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 16), skin);
    head.position.set(0, 1.62, 0); head.scale.set(0.88, 1.16, 1); head.castShadow = true; this.root.add(head);
    const cut = new THREE.Mesh(new THREE.SphereGeometry(0.113, 20, 14, 0, Math.PI * 2, 0, Math.PI * (r() < 0.35 ? 0.72 : 0.5)), hair);
    cut.position.set(0, 1.64, 0.012); cut.scale.set(0.92, 1.14, 1.04); cut.rotation.x = 0.35; this.root.add(cut);
    for (const s of [-1, 1]) {
      const L = new THREE.Group(); L.position.set(s * 0.088, 0.92, 0); this.root.add(L); this.legs.push(L);
      cap(0.072 * bulk, 0.34, leg, L, 0, -0.22, 0); cap(0.055, 0.33, leg, L, 0, -0.6, 0.01);
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.07, 0.24), shoe); f.position.set(0, -0.88, -0.045); f.castShadow = true; L.add(f);
      const A = new THREE.Group(); A.position.set(s * 0.205 * bulk, 1.38, 0); A.rotation.z = s * 0.09; this.root.add(A); this.arms.push(A);
      cap(0.048, 0.22, top, A, 0, -0.14, 0); cap(0.04, 0.22, sleeve, A, 0, -0.4, -0.015);
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.043, 10, 8), skin); h.position.set(0, -0.57, -0.02); A.add(h);
    }
    if (opts.bag ?? r() < 0.25) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.42, 0.16), std(col(0.1, 0.5))); b.position.set(0, 1.2, 0.2); b.castShadow = true; this.root.add(b); }
    this.root.scale.setScalar(k);
    this.body = collider('person', 0, H / 2, 0, 0.46 * k, H, 0.28 * k);
  }

  place(x: number, z: number, yaw: number, y = 0): void {
    this.root.position.set(x, y, z); this.root.rotation.y = yaw;
    Object.assign(this.body, { x, z, y: y + this.height / 2, cos: Math.cos(yaw), sin: Math.sin(yaw) });
  }

  /** Advance the walk cycle by the distance covered (m); 0 relaxes to a standing pose. */
  stride(distance: number, amount = 1): void {
    this.phase += distance * 4.2;
    const s = Math.sin(this.phase) * 0.5 * amount;
    this.legs[0].rotation.x = s; this.legs[1].rotation.x = -s;
    this.arms[0].rotation.x = -s * 0.8; this.arms[1].rotation.x = s * 0.8;
    this.root.position.y += Math.abs(Math.cos(this.phase)) * 0.012 * amount;
  }

  /** Keep the right arm forward, as when holding a cane. */
  hold(angle: number): void { this.arms[1].rotation.x = angle; }

  pose(legSwing: number, armL: number, armR: number): void {
    this.legs[0].rotation.x = legSwing; this.legs[1].rotation.x = -legSwing;
    this.arms[0].rotation.x = armL; this.arms[1].rotation.x = armR;
  }
}

export type ObstacleKind = 'chair' | 'carton' | 'bin' | 'plant' | 'table' | 'sign' | 'cart' | 'cabinet';
export const OBSTACLES: readonly ObstacleKind[] = ['chair', 'carton', 'bin', 'plant', 'table', 'sign', 'cart', 'cabinet'];

export function addObstacle(k: Kit, kind: ObstacleKind, x: number, z: number, yaw: number): void {
  const r = k.r, g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; k.root.add(g);
  const c = (l0: number, l1: number, s = 0.5) => std(new THREE.Color().setHSL(r(), span(r, 0, s), span(r, l0, l1)));
  const box = (m: THREE.Material, w: number, h: number, d: number, px: number, py: number, pz: number) => k.mesh(new THREE.BoxGeometry(w, h, d), m, px, py, pz, 0, g);
  const cyl = (m: THREE.Material, a: number, b: number, h: number, px: number, py: number, pz: number) => k.mesh(new THREE.CylinderGeometry(a, b, h, 20), m, px, py, pz, 0, g);
  const hit = (w: number, h: number, d: number, y = h / 2) => k.colliders.push(collider('obstacle', x, y, z, w, h, d, yaw));
  if (kind === 'chair') {
    const m = c(0.1, 0.6), leg = std(0x33363a, 0.4);
    box(m, 0.44, 0.05, 0.42, 0, 0.46, 0); box(m, 0.44, 0.46, 0.04, 0, 0.74, 0.21);
    for (const a of [-0.19, 0.19]) for (const b of [-0.18, 0.18]) cyl(leg, 0.014, 0.014, 0.46, a, 0.23, b);
    hit(0.46, 0.97, 0.46);
  } else if (kind === 'carton') {
    const m = std(new THREE.Color().setHSL(0.085, 0.42, span(r, 0.35, 0.6))); let y = 0; const n = pick(r, [2, 3, 3, 4]);
    for (let i = 0; i < n; i++) { const h = span(r, 0.28, 0.42), w = span(r, 0.42, 0.6); const b = box(m, w, h, w * 0.8, span(r, -0.04, 0.04), y + h / 2, 0); b.rotation.y = span(r, -0.2, 0.2); box(std(0xc9b48c), 0.06, 0.004, w * 0.8, 0, y + h + 0.002, 0); y += h; }
    hit(0.55, y, 0.46);
  } else if (kind === 'bin') {
    const h = span(r, 0.75, 1.1), m = c(0.08, 0.5); cyl(m, 0.24, 0.2, h, 0, h / 2, 0); cyl(std(0x1c1e20), 0.25, 0.25, 0.05, 0, h + 0.025, 0); hit(0.46, h, 0.46);
  } else if (kind === 'plant') {
    cyl(c(0.2, 0.75, 0.3), 0.2, 0.15, 0.36, 0, 0.18, 0); const leaf = std(new THREE.Color().setHSL(span(r, 0.24, 0.38), 0.45, span(r, 0.14, 0.32)));
    for (let i = 0; i < 16; i++) { const L = k.mesh(new THREE.SphereGeometry(0.16, 8, 6), leaf, span(r, -0.18, 0.18), span(r, 0.6, 1.35), span(r, -0.18, 0.18), 0, g); L.scale.set(0.5, 1.5, 0.28); L.rotation.set(span(r, -0.8, 0.8), r() * 6, span(r, -0.8, 0.8)); }
    hit(0.5, 1.4, 0.5);
  } else if (kind === 'table') {
    const m = c(0.25, 0.75, 0.4), leg = std(0x2b2d30, 0.4); box(m, 1.1, 0.04, 0.6, 0, 0.75, 0);
    for (const a of [-0.5, 0.5]) for (const b of [-0.25, 0.25]) box(leg, 0.04, 0.73, 0.04, a, 0.365, b);
    box(std(0x16181b), 0.34, 0.22, 0.02, 0.1, 0.89, 0); hit(1.1, 1.0, 0.6);
  } else if (kind === 'sign') {
    const m = std(0xf2c100, 0.6); for (const s of [-1, 1]) { const b = box(m, 0.3, 0.68, 0.02, 0, 0.33, s * 0.11); b.rotation.x = s * -0.3; }
    hit(0.32, 0.66, 0.36);
  } else if (kind === 'cart') {
    const m = std(0x8b9095, 0.35); box(m, 0.5, 0.03, 0.8, 0, 0.2, 0); box(m, 0.5, 0.03, 0.8, 0, 0.85, 0); box(c(0.2, 0.7), 0.42, 0.4, 0.6, 0, 1.06, 0);
    for (const a of [-0.23, 0.23]) for (const b of [-0.38, 0.38]) box(m, 0.03, 0.95, 0.03, a, 0.5, b); hit(0.52, 1.26, 0.82);
  } else {
    const h = span(r, 1.1, 1.75), m = c(0.2, 0.8, 0.25); box(m, 0.6, h, 0.42, 0, h / 2, 0);
    for (let y = 0.3; y < h - 0.1; y += 0.38) { box(std(0x202326), 0.56, 0.008, 0.002, 0, y + 0.12, 0.212); box(std(0x9a9ea2, 0.3), 0.12, 0.02, 0.02, 0, y, 0.22); }
    hit(0.6, h, 0.42);
  }
}
