import * as THREE from 'three';
import { AUTRE, Pose, Truth, groundTruth, sonar } from './geometry';
import { Kit, Rnd, pick, randomStyle, span } from './kit';
import { OBSTACLES, Person, addObstacle } from './people';

/** One domain-randomised place (corridor or room) with an optional hazard at the far end. */
export class RandomScene {
  readonly scene = new THREE.Scene();
  readonly kit: Kit;
  private width: number; private length: number;
  private hazards: { x: number; z: number }[] = [];
  private stairsAt: { x: number; z: number; yaw: number } | null = null;

  constructor(readonly r: Rnd) {
    const style = randomStyle(r), k = (this.kit = new Kit(r, style));
    this.scene.add(k.root);
    const room = r() < 0.5;
    const W = (this.width = room ? span(r, 4, 9) : span(r, 1.5, 3.4)), L = (this.length = room ? span(r, 6, 12) : span(r, 7, 20)), H = span(r, 2.4, 3.5);
    const end = pick(r, ['wall', 'wall', 'door', 'up', 'up', 'down', 'down', 'open'] as const);
    const x0 = -W / 2, x1 = W / 2, zEnd = -L;
    const sw = room ? span(r, 1.2, 2.2) : W, sx = room ? span(r, x0 + sw / 2, x1 - sw / 2) : 0, steps = Math.round(span(r, 7, 15)), rise = span(r, 0.14, 0.19), tread = span(r, 0.25, 0.33), run = steps * tread;
    k.floor(x0, 1.5, x1, zEnd);
    k.wall(x0, 1.5, x1, 1.5, H);
    const far = end === 'up' || end === 'down' ? zEnd - run - 1.5 : end === 'open' ? zEnd - 9 : zEnd;
    const top = end === 'up' ? H + steps * rise : H;
    // side walls: long corridors run past the stairs, rooms close around the opening
    if (room) {
      k.wall(x0, 1.5, x0, zEnd, H); k.wall(x1, 1.5, x1, zEnd, H);
      if (end === 'up' || end === 'down') {
        if (sx - sw / 2 - x0 > 0.05) k.wall(x0, zEnd, sx - sw / 2, zEnd, H);
        if (x1 - sx - sw / 2 > 0.05) k.wall(sx + sw / 2, zEnd, x1, zEnd, H);
        for (const s of [-1, 1]) k.wall(sx + (s * sw) / 2, zEnd, sx + (s * sw) / 2, far, top + 3, -3, false);
      }
    } else { for (const s of [-1, 1]) { k.wall((s * W) / 2, 1.5, (s * W) / 2, zEnd, H); if (far !== zEnd) k.wall((s * W) / 2, zEnd, (s * W) / 2, far, top + 3, end === 'open' ? 0 : -3, false); } }
    if (end === 'open') { k.floor(x0, zEnd, x1, far); k.wall(x0, far, x1, far, H); k.ceiling(x0, zEnd, x1, far, H); }
    else if (end === 'up' || end === 'down') {
      k.stairs(sx, zEnd, 0, sw, steps, rise, tread, end === 'down', r() < 0.75);
      if (end === 'down' && r() < 0.6) k.tactile(sx, zEnd, 0, sw, new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.13, r() < 0.4 ? 0.8 : 0.05, pick(r, [0.12, 0.55, 0.85])), roughness: 0.8 }));
      const y = (end === 'up' ? 1 : -1) * steps * rise;
      k.solid('floor', style.floor, sw, 0.2, 1.5, sx, y - 0.1, zEnd - run - 0.75);
      k.wall(sx - sw / 2, far, sx + sw / 2, far, H, y);
      k.ceiling(sx - sw / 2, zEnd, sx + sw / 2, far, end === 'up' ? top : H);
      this.stairsAt = { x: sx, z: zEnd, yaw: 0 };
      this.hazards.push({ x: sx, z: zEnd });
    } else {
      k.wall(x0, zEnd, x1, zEnd, H);
      if (end === 'door') { const dx = room ? span(r, x0 + 0.8, x1 - 0.8) : span(r, -0.2, 0.2) * W; k.door(dx, zEnd + 0.06, 0, 0, r() < 0.4); this.hazards.push({ x: dx, z: zEnd }); }
      else this.hazards.push({ x: span(r, -0.4, 0.4) * W, z: zEnd });
    }
    k.ceiling(x0, 1.5, x1, zEnd, H);
    for (let z = -1; z > -L + 1; z -= span(r, 1.8, 3.4)) for (const s of [-1, 1]) {
      const q = r();
      if (q < 0.3) k.door((s * W) / 2 - s * 0.05, z, (-s * Math.PI) / 2, 0, r() < 0.4);
      else if (q < 0.45) { const m = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(r(), 0.4, span(r, 0.2, 0.8)) }); k.mesh(new THREE.BoxGeometry(0.03, span(r, 0.4, 1), span(r, 0.5, 1.4)), m, (s * W) / 2 - s * 0.09, 1.55, z); }
    }
    // wall ends and pillars: convex corners are common in halls and look unlike a flat wall
    if (room) for (let i = 0; i < pick(r, [0, 1, 1, 2]); i++) {
      const px = span(r, x0 + 0.6, x1 - 0.6), pz = -span(r, 2, L - 1), long = r() < 0.6 ? span(r, 0.8, 2.6) : span(r, 0.3, 0.6), thick = span(r, 0.15, 0.6), turned = r() < 0.5;
      if (this.stairsAt && Math.abs(px - sx) < sw / 2 + 1.4 && pz < zEnd + 2.5) continue;
      k.solid('wall', style.wall, turned ? thick : long, H, turned ? long : thick, px, H / 2, pz);
      k.mesh(new THREE.BoxGeometry((turned ? thick : long) + 0.03, 0.1, (turned ? long : thick) + 0.03), style.trim, px, 0.05, pz);
      this.hazards.push({ x: px, z: pz });
    }
    // people and objects: some in the way, some along the walls
    const nPeople = pick(r, [0, 1, 1, 2, 3]), nObj = pick(r, [0, 1, 1, 2, 3]);
    for (let i = 0; i < nPeople; i++) {
      const p = new Person(r), x = span(r, -0.42, 0.42) * W, z = -span(r, 2.5, Math.max(3, L - 1.2));
      p.place(x, z, r() * 6.28); if (r() < 0.6) p.stride(r() * 2); else p.pose(span(r, -0.1, 0.1), span(r, -0.9, 0.2), span(r, -0.9, 0.2));
      k.root.add(p.root); k.colliders.push(p.body); this.hazards.push({ x, z });
    }
    for (let i = 0; i < nObj; i++) {
      const wallSide = r() < 0.5, x = wallSide ? pick(r, [-1, 1]) * (W / 2 - 0.4) : span(r, -0.35, 0.35) * W, z = -span(r, 2.5, Math.max(3, L - 1.2));
      addObstacle(k, pick(r, OBSTACLES), x, z, r() * 6.28); if (!wallSide) this.hazards.push({ x, z });
    }
    // light: hemisphere fill, a key light with shadows, ceiling lamps, sometimes a strong window
    const temp = () => new THREE.Color().setHSL(span(r, 0.07, 0.15), span(r, 0, 0.35), 0.9);
    this.scene.background = new THREE.Color().setHSL(0.6, 0.05, span(r, 0.02, 0.5));
    this.scene.add(new THREE.HemisphereLight(temp(), 0x80786c, span(r, 0.5, 2)));
    const key = new THREE.DirectionalLight(temp(), span(r, 0.3, 1.8)); key.position.set(span(r, -3, 3), 6, span(r, -L, 2)); key.target.position.set(0, 0, -L / 2);
    key.castShadow = true; key.shadow.mapSize.set(512, 512); const c = key.shadow.camera; c.left = -8; c.right = 8; c.top = 12; c.bottom = -12; c.far = 30; key.shadow.bias = -0.002;
    k.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.position.y > H) o.castShadow = false; });
    this.scene.add(key, key.target);
    const n = Math.min(3, Math.max(1, Math.round(L / 6)));
    for (let i = 0; i < n; i++) { const z = -((i + 0.5) / n) * L; k.lamp(0, H, z, 1.1, 0.28); const p = new THREE.PointLight(temp(), span(r, 1, 14), 9, 1.8); p.position.set(0, H - 0.25, z); this.scene.add(p); }
    if (end === 'down' || end === 'up') { const p = new THREE.PointLight(temp(), span(r, 0.5, 8), 9, 1.8); p.position.set(sx, (end === 'up' ? top : H) - 0.6, zEnd - run * 0.6); this.scene.add(p); }
  }

  /** Random camera pose, biased towards looking at a hazard at a useful distance. */
  pose(): Pose {
    const r = this.r, y = span(r, 1.05, 1.6), base = { y, floorY: 0, pitch: span(r, -0.6, -0.14), roll: span(r, -0.09, 0.09), fov: span(r, 52, 74) };
    if (this.hazards.length && r() < 0.8) {
      const h = pick(r, this.hazards), d = span(r, 0.35, 3.6), wide = this.width > 3.6 && r() < 0.5 ? 1.15 : 0.45, a = span(r, -wide, wide);
      const x = h.x + Math.sin(a) * d, z = h.z + Math.cos(a) * d;
      if (Math.abs(x) < this.width / 2 - 0.3 && z < 1 && z > -this.length + 0.15) return { x, z, yaw: a + span(r, -0.26, 0.26), ...base };
    }
    if (r() < 0.5) return { x: span(r, -0.5, 0.5) * (this.width - 0.8), z: span(r, -this.length + 0.4, 0.8), yaw: r() * 6.28, ...base };
    return { x: span(r, -0.5, 0.5) * (this.width - 0.8), z: span(r, -this.length * 0.7, 0.8), yaw: span(r, -0.3, 0.3), ...base };
  }

  truth(p: Pose): Truth { return groundTruth(p, this.kit.colliders); }
  distance(p: Pose): number { return sonar(p, this.kit.colliders, this.r); }
  /** The camera must not be inside a solid. */
  free(p: Pose): boolean {
    return !this.kit.colliders.some((c) => {
      const dx = p.x - c.x, dz = p.z - c.z, lx = dx * c.cos - dz * c.sin, lz = dx * c.sin + dz * c.cos;
      return c.cls !== 'floor' && c.cls !== 'ceil' && Math.abs(lx) < c.hx + 0.22 && Math.abs(lz) < c.hz + 0.22 && Math.abs(p.y - 0.5 - c.y) < c.hy + 0.5;
    });
  }
  dispose(): void {
    this.kit.dispose();
    this.scene.traverse((o) => (o as THREE.DirectionalLight).shadow?.dispose?.());
    this.scene.clear();
  }
}
export { AUTRE };
