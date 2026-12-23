import * as THREE from 'three';
import { Collider } from './geometry';
import { Kit, Style, rngStyle } from './buildingStyle';
import { Person, addObstacle } from './people';
import { rng } from './geometry';

/** Layers: 0 = seen by everyone, 1 = helpers for the spectator only, 2 = ceilings, seen only by the chest camera. */
export const LAYER_HELPER = 1, LAYER_CEILING = 2;

interface Pacer { person: Person; a: THREE.Vector2; b: THREE.Vector2; t: number; speed: number; dir: 1 | -1 }

/**
 * The demo building: corridor, hall, closed doors, stairs up, stairs down, people and clutter.
 * It is never used for training, so live accuracy here is measured on an unseen place.
 */
export class Building {
  readonly scene = new THREE.Scene();
  readonly kit: Kit;
  readonly colliders: Collider[];
  readonly blocker: Person;
  private blockerX = 0.05;
  private blockerAside = false;
  private pacers: Pacer[] = [];

  constructor() {
    const r = rng(2026), style: Style = rngStyle(r), k = (this.kit = new Kit(r, style));
    this.colliders = k.colliders;
    this.scene.add(k.root);
    this.scene.background = new THREE.Color(0xdfe3e2);
    const H = 2.9, cw = 1.3, hz0 = -18, hz1 = -28, hx0 = -8, hx1 = 6, sy0 = -25.1, sy1 = -22.9;

    // corridor
    k.floor(-cw, 2.5, cw, hz0); k.ceiling(-cw, 2.5, cw, hz0, H);
    k.wall(-cw, 2.5, cw, 2.5, H); k.wall(-cw, 2.5, -cw, hz0, H); k.wall(cw, 2.5, cw, hz0, H);
    // hall, with openings for the two staircases
    k.floor(hx0, hz0, hx1, hz1); k.ceiling(hx0, hz0, hx1, hz1, H);
    k.wall(hx0, hz0, -cw, hz0, H); k.wall(cw, hz0, hx1, hz0, H); k.wall(hx0, hz1, hx1, hz1, H);
    k.wall(hx0, hz0, hx0, sy1, H); k.wall(hx0, sy0, hx0, hz1, H);
    k.wall(hx1, hz0, hx1, sy1, H); k.wall(hx1, sy0, hx1, hz1, H);
    const steps = 12, rise = 0.165, tread = 0.3, run = steps * tread, wz = (sy0 + sy1) / 2, sw = sy1 - sy0;
    // stairs up, towards -x
    k.stairs(hx0, wz, Math.PI / 2, sw, steps, rise, tread, false);
    k.solid('floor', style.floor, 1.6, 0.2, sw, hx0 - run - 0.8, steps * rise - 0.1, wz);
    for (const z of [sy0, sy1]) k.wall(hx0 - run - 1.6, z, hx0, z, H + steps * rise, 0, false);
    k.wall(hx0 - run - 1.6, sy0, hx0 - run - 1.6, sy1, H, steps * rise);
    k.ceiling(hx0 - run - 1.6, sy0, hx0, sy1, H + steps * rise);
    // stairs down, towards +x
    k.stairs(hx1, wz, -Math.PI / 2, sw, steps, rise, tread, true);
    k.tactile(hx1, wz, -Math.PI / 2, sw, new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.8 }));
    k.solid('floor', style.floor, 1.6, 0.2, sw, hx1 + run + 0.8, -steps * rise - 0.1, wz);
    for (const z of [sy0, sy1]) k.wall(hx1, z, hx1 + run + 1.6, z, H + steps * rise, -steps * rise, false);
    k.wall(hx1 + run + 1.6, sy0, hx1 + run + 1.6, sy1, H + steps * rise, -steps * rise);
    k.ceiling(hx1, sy0, hx1 + run + 1.6, sy1, H);

    // doors
    const names = ['A 101', 'A 102', 'A 103', 'A 104', 'A 105', 'A 106'];
    [[-1, -2.2], [1, -4.6], [-1, -6.4], [1, -10], [-1, -11.6], [1, -15.4]].forEach(([s, z], i) => {
      k.door(s * (cw - 0.05), z, (-s * Math.PI) / 2, 0, i % 2 === 0);
      this.plate(names[i], s * (cw - 0.075), 1.62, z + 0.82, (-s * Math.PI) / 2);
    });
    k.door(0, hz1 + 0.05, 0, 0, false); this.plate('AMPHI 1', 0.9, 1.62, hz1 + 0.078, 0, 0.5);
    k.door(-5.2, hz1 + 0.05, 0, 0, true); k.door(3.9, hz0 - 0.05, Math.PI, 0, true);
    this.poster(-cw + 0.075, 1.6, -4.3, Math.PI / 2, 0x2f5d62); this.poster(cw - 0.075, 1.6, -7.6, -Math.PI / 2, 0xb5533c); this.poster(-cw + 0.075, 1.6, -14.6, Math.PI / 2, 0xd8a531);
    this.poster(2.6, 1.6, hz1 + 0.075, 0, 0x3d5a80); this.poster(-3.2, 1.6, hz1 + 0.075, 0, 0x7a4b63);

    // furniture and clutter
    addObstacle(k, 'carton', -0.35, -12.9, 0.25);
    addObstacle(k, 'plant', -7.4, -18.6, 0); addObstacle(k, 'plant', 5.4, -27.4, 0); addObstacle(k, 'bin', 1.9, -18.5, 0);
    for (const x of [-3.6, -4.3]) addObstacle(k, 'chair', x, -18.6, Math.PI);
    addObstacle(k, 'table', 3.2, -27.3, 0); addObstacle(k, 'cabinet', -7.55, -27.4, Math.PI / 2);

    // people
    const mk = (top: number, legs: number, h: number) => { const p = new Person(r, { top, legs, height: h }); k.root.add(p.root); this.colliders.push(p.body); return p; };
    this.blocker = mk(0x27506b, 0x23252b, 1.78);
    this.pacers = [
      { person: mk(0xa33f2f, 0x2b3240, 1.68), a: new THREE.Vector2(-6.6, -20.2), b: new THREE.Vector2(4.6, -20.6), t: 0.15, speed: 0.75, dir: 1 },
      { person: mk(0xd9c8a4, 0x3a332c, 1.83), a: new THREE.Vector2(-3.4, -26.9), b: new THREE.Vector2(-6.8, -26.7), t: 0.5, speed: 0.5, dir: 1 },
    ];
    this.reset();

    // light
    this.scene.add(new THREE.HemisphereLight(0xfffaf0, 0x9a9384, 1.35));
    const sun = new THREE.DirectionalLight(0xfff1dc, 1.7); sun.position.set(7, 15, -6); sun.target.position.set(-1, 0, -16); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); const c = sun.shadow.camera; c.left = -15; c.right = 15; c.top = 17; c.bottom = -17; c.near = 1; c.far = 40; sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);
    for (const [x, z] of [[0, -1], [0, -6], [0, -11], [0, -16], [-4.5, -21], [2.5, -21], [-4.5, -25.5], [2.5, -25.5]]) k.lamp(x, H, z, 1.2, 0.3);
    for (const [x, z] of [[0, -3], [0, -12], [-4, -23], [3, -23]]) { const p = new THREE.PointLight(0xfff4e2, 6, 9, 1.8); p.position.set(x, H - 0.3, z); this.scene.add(p); }

    k.root.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      if (m.material === style.ceil || m.material === style.glow) { m.layers.set(LAYER_CEILING); m.castShadow = false; }
    });
  }

  private label(w: number, h: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void): THREE.MeshStandardMaterial {
    const cv = document.createElement('canvas'); cv.width = Math.round(w * 700); cv.height = Math.round(h * 700);
    draw(cv.getContext('2d')!, cv.width, cv.height);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 });
  }
  private plate(text: string, x: number, y: number, z: number, yaw: number, w = 0.3): void {
    const m = this.label(w, 0.14, (g, W, H) => { g.fillStyle = '#1f2a30'; g.fillRect(0, 0, W, H); g.fillStyle = '#f3f1ea'; g.font = `600 ${H * 0.56}px "IBM Plex Sans", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, W / 2, H / 2 + 2); });
    this.kit.mesh(new THREE.PlaneGeometry(w, 0.14), m, x, y, z, yaw);
  }
  private poster(x: number, y: number, z: number, yaw: number, color: number): void {
    const css = '#' + color.toString(16).padStart(6, '0');
    const m = this.label(0.6, 0.85, (g, W, H) => { g.fillStyle = '#f4f0e6'; g.fillRect(0, 0, W, H); g.fillStyle = css; g.fillRect(W * 0.08, H * 0.06, W * 0.84, H * 0.5); g.fillStyle = '#23292c'; for (let i = 0; i < 6; i++) g.fillRect(W * 0.08, H * (0.63 + i * 0.05), W * (0.8 - (i % 3) * 0.16), H * 0.018); });
    this.kit.mesh(new THREE.PlaneGeometry(0.6, 0.85), m, x, y, z, yaw);
  }

  /** The person standing in the corridor steps aside once warned (called by the mission). */
  stepAside(): void { this.blockerAside = true; }

  /** Same start for every demonstration: the passers-by too go back to where they were when the page opened. */
  restart(): void { this.reset(); this.pacers.forEach((p, i) => { p.t = i ? 0.5 : 0.15; p.dir = 1; }); }
  reset(): void {
    this.blockerAside = false; this.blockerX = 0.05;
    this.blocker.place(this.blockerX, -7.6, Math.PI * 0.94); this.blocker.pose(0.04, -0.7, -0.15);
  }

  update(dt: number): void {
    for (const p of this.pacers) {
      const L = p.a.distanceTo(p.b); p.t += (p.dir * p.speed * dt) / L;
      if (p.t > 1 || p.t < 0) { p.dir = p.dir === 1 ? -1 : 1; p.t = Math.max(0, Math.min(1, p.t)); }
      const x = p.a.x + (p.b.x - p.a.x) * p.t, z = p.a.y + (p.b.y - p.a.y) * p.t;
      p.person.place(x, z, Math.atan2(-(p.b.x - p.a.x) * p.dir, -(p.b.y - p.a.y) * p.dir)); p.person.stride(p.speed * dt);
    }
    if (this.blockerAside && this.blockerX < 0.95) {
      this.blockerX = Math.min(0.95, this.blockerX + dt * 0.7);
      this.blocker.place(this.blockerX, -7.6, this.blockerX < 0.94 ? -Math.PI / 2 : Math.PI / 2); this.blocker.stride(dt * 0.7, this.blockerX < 0.94 ? 1 : 0);
    }
  }
}
