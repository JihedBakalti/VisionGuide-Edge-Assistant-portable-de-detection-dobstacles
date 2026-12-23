import * as THREE from 'three';
import { Collider, Cls, collider } from './geometry';

export type Rnd = () => number;
export type Surface = 'paint' | 'tiles' | 'wood' | 'terrazzo' | 'concrete' | 'brick' | 'carpet' | 'plain';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const pick = <T>(r: Rnd, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
export const span = (r: Rnd, a: number, b: number) => lerp(a, b, r());

function shade(c: THREE.Color, k: number): string {
  const q = c.clone(); const f = (v: number) => Math.round(255 * Math.max(0, Math.min(1, v * k)));
  const s = q.convertLinearToSRGB();
  return `rgb(${f(s.r)},${f(s.g)},${f(s.b)})`;
}

/** Procedural surface texture. `metres` is the real-world size covered by one repeat. */
export function surface(kind: Surface, color: THREE.ColorRepresentation, r: Rnd, metres = 2, rough = 0.85, fine = false): THREE.MeshStandardMaterial {
  const base = new THREE.Color(color);
  const mat = new THREE.MeshStandardMaterial({ roughness: rough, metalness: 0 });
  mat.userData.metres = metres;
  if (kind === 'plain') { mat.color = base; return mat; }
  // `fine` keeps grains at their real size (a few millimetres) for close-up views
  const N = fine ? 1024 : 256, q2 = fine ? 16 : 1;
  const cv = document.createElement('canvas'); cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  g.fillStyle = shade(base, 1); g.fillRect(0, 0, N, N);
  const speck = (n: number, amp: number, size: number) => {
    for (let i = 0; i < n * q2; i++) {
      g.fillStyle = shade(base, 1 + (r() - 0.5) * amp);
      const s = 1 + r() * size; g.fillRect(r() * N, r() * N, s, s);
    }
  };
  const blotch = (n: number, amp: number, size: number) => {
    for (let i = 0; i < n; i++) {
      const x = r() * N, y = r() * N, R = size * (N / 256) * (0.4 + r());
      const q = g.createRadialGradient(x, y, 0, x, y, R);
      const up = r() < 0.5; q.addColorStop(0, up ? `rgba(255,255,255,${amp})` : `rgba(0,0,0,${amp})`); q.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = q; g.fillRect(x - R, y - R, 2 * R, 2 * R);
    }
  };
  if (kind === 'paint') { blotch(14, fine ? 0.012 : 0.05, 90); speck(900, 0.08, 1.5); }
  if (kind === 'concrete') { blotch(40, 0.09, 70); speck(1500, 0.25, 1.8); }
  if (kind === 'carpet') { speck(5200, 0.34, 2); }
  if (kind === 'terrazzo') {
    for (let i = 0; i < 620 * q2; i++) {
      g.fillStyle = shade(base, pick(r, [0.45, 0.62, 0.8, 1.2, 1.35]));
      g.beginPath(); g.ellipse(r() * N, r() * N, 1 + r() * 4, 1 + r() * 2.5, r() * 3, 0, 7); g.fill();
    }
  }
  if (kind === 'tiles') {
    const n = pick(r, [2, 3, 4]), s = N / n, checker = r() < 0.18;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = 1 + (r() - 0.5) * 0.1 - (checker && (i + j) % 2 ? 0.45 : 0);
      g.fillStyle = shade(base, k); g.fillRect(i * s, j * s, s, s);
    }
    blotch(18, 0.05, 50);
    g.strokeStyle = shade(base, pick(r, [0.6, 0.75, 1.15])); g.lineWidth = 1.5 + r() * 2;
    for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, N); g.moveTo(0, i * s); g.lineTo(N, i * s); g.stroke(); }
  }
  if (kind === 'wood') {
    const n = pick(r, [4, 6, 8]), s = N / n;
    for (let i = 0; i < n; i++) {
      const k = 1 + (r() - 0.5) * 0.28;
      g.fillStyle = shade(base, k); g.fillRect(i * s, 0, s, N);
      for (let q = 0; q < 14; q++) { g.fillStyle = shade(base, k * (0.86 + r() * 0.2)); g.fillRect(i * s + r() * s, 0, 0.8, N); }
      g.fillStyle = shade(base, 0.5); g.fillRect(i * s, 0, 1.4, N);
    }
  }
  if (kind === 'brick') {
    g.fillStyle = shade(base, 1.35); g.fillRect(0, 0, N, N);
    const h = N / 16;
    for (let y = 0; y < 16; y++) for (let x = -1; x < 5; x++) {
      g.fillStyle = shade(base, 0.8 + r() * 0.35);
      g.fillRect(x * (N / 4) + (y % 2) * (N / 8) + 1.5, y * h + 1.5, N / 4 - 3, h - 3);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  mat.map = t;
  return mat;
}

/** Box geometry whose UVs are in metres, so textures keep their real size on every wall. */
export function metricBox(w: number, h: number, d: number, metres: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, (uv.getX(i) * dims[f][0]) / metres, (uv.getY(i) * dims[f][1]) / metres);
  }
  return g;
}

export interface Style {
  wall: THREE.Material; floor: THREE.Material; ceil: THREE.Material; door: THREE.Material; frame: THREE.Material;
  step: THREE.Material; riser: THREE.Material; nosing: THREE.Material | null; trim: THREE.Material; metal: THREE.Material;
  glow: THREE.Material;
}

/** Builds visible meshes and their colliders together. */
export class Kit {
  readonly root = new THREE.Group();
  readonly colliders: Collider[] = [];
  constructor(readonly r: Rnd, readonly style: Style) {}

  mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, yaw = 0, parent: THREE.Object3D = this.root): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.y = yaw; m.castShadow = m.receiveShadow = true;
    parent.add(m); return m;
  }

  solid(cls: Cls, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, yaw = 0): THREE.Mesh {
    this.colliders.push(collider(cls, x, y, z, w, h, d, yaw));
    return this.mesh(metricBox(w, h, d, (mat.userData.metres as number) ?? 2), mat, x, y, z, yaw);
  }

  /** Wall segment between two floor points, optionally with a skirting board on both sides. */
  wall(x0: number, z0: number, x1: number, z1: number, h: number, y0 = 0, skirting = true): void {
    const L = Math.hypot(x1 - x0, z1 - z0), yaw = -Math.atan2(z1 - z0, x1 - x0), t = 0.14;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    this.solid('wall', this.style.wall, L, h, t, cx, y0 + h / 2, cz, yaw);
    if (skirting) this.mesh(new THREE.BoxGeometry(L, 0.1, t + 0.03), this.style.trim, cx, y0 + 0.05, cz, yaw);
  }

  floor(x0: number, z0: number, x1: number, z1: number, y = 0): void {
    this.solid('floor', this.style.floor, Math.abs(x1 - x0), 0.2, Math.abs(z1 - z0), (x0 + x1) / 2, y - 0.1, (z0 + z1) / 2);
  }

  ceiling(x0: number, z0: number, x1: number, z1: number, y: number): void {
    const m = this.solid('ceil', this.style.ceil, Math.abs(x1 - x0), 0.12, Math.abs(z1 - z0), (x0 + x1) / 2, y + 0.06, (z0 + z1) / 2);
    m.castShadow = false;
  }

  lamp(x: number, y: number, z: number, w = 1.2, d = 0.3, yaw = 0): void {
    const m = this.mesh(new THREE.BoxGeometry(w, 0.05, d), this.style.glow, x, y - 0.03, z, yaw);
    m.castShadow = m.receiveShadow = false;
  }

  /** Door leaf (0.92 x 2.08 m) with frame, handle, optional window. yaw = 0 faces +z. */
  door(x: number, z: number, yaw: number, open = 0, glazed = false): void {
    const s = this.style, w = 0.92, h = 2.08, g = new THREE.Group();
    g.position.set(x, 0, z); g.rotation.y = yaw; this.root.add(g);
    const fr = (fw: number, fh: number, px: number, py: number) => this.mesh(new THREE.BoxGeometry(fw, fh, 0.2), s.frame, px, py, 0, 0, g);
    fr(0.09, h + 0.09, -w / 2 - 0.045, (h + 0.09) / 2); fr(0.09, h + 0.09, w / 2 + 0.045, (h + 0.09) / 2); fr(w + 0.18, 0.09, 0, h + 0.045);
    const leaf = new THREE.Group(); leaf.position.set(-w / 2, 0, 0); leaf.rotation.y = open; g.add(leaf);
    this.mesh(metricBox(w, h, 0.05, (s.door.userData.metres as number) ?? 2), s.door, w / 2, h / 2, 0, 0, leaf);
    for (const f of [0.045, -0.045]) {
      this.mesh(new THREE.BoxGeometry(0.13, 0.022, 0.03), s.metal, w - 0.12, 1.02, f, 0, leaf);
      if (glazed) this.mesh(new THREE.BoxGeometry(0.22, 0.75, 0.012), new THREE.MeshStandardMaterial({ color: 0x9fb4bf, roughness: 0.15, metalness: 0.2 }), w / 2 + 0.12, 1.5, f * 0.65, 0, leaf);
    }
    const a = yaw + open, hx = x - (w / 2) * Math.cos(yaw), hz = z + (w / 2) * Math.sin(yaw);
    this.colliders.push(collider('door', hx + (w / 2) * Math.cos(a), h / 2, hz - (w / 2) * Math.sin(a), w, h, open ? 0.05 : 0.2, a));
  }

  /** Straight flight starting at (x, z) and running along yaw's forward direction (-z at yaw 0). */
  stairs(x: number, z: number, yaw: number, width: number, steps: number, rise: number, tread: number, down: boolean, rails = true, y0 = 0): void {
    const s = this.style, fx = -Math.sin(yaw), fz = -Math.cos(yaw), sg = down ? -1 : 1;
    for (let i = 0; i < steps; i++) {
      const top = down ? y0 - rise * (i + 1) : y0 + rise * (i + 1), c = tread * (i + 0.5);
      const H = down ? 0.2 : Math.min(rise * (i + 1), 0.5);
      const px = x + fx * c, pz = z + fz * c;
      this.colliders.push(collider('stair', px, top - H / 2, pz, width, H, tread + 0.02, yaw));
      this.mesh(metricBox(width, H - 0.03, tread, 1), s.riser, px, top - 0.03 - (H - 0.03) / 2, pz, yaw);
      this.mesh(metricBox(width, 0.03, tread + 0.03, 1), s.step, px - fx * 0.015 * sg, top - 0.015, pz - fz * 0.015 * sg, yaw);
      if (s.nosing) this.mesh(new THREE.BoxGeometry(width, 0.032, 0.05), s.nosing, px - fx * sg * (tread / 2 + 0.006), top - 0.014, pz - fz * sg * (tread / 2 + 0.006), yaw);
    }
    // going down, the edge that matters most is the landing itself
    if (s.nosing && down) this.mesh(new THREE.BoxGeometry(width, 0.012, 0.05), s.nosing, x - fx * 0.027, y0 + 0.003, z - fz * 0.027, yaw);
    if (!rails) return;
    const L = Math.hypot(steps * tread, steps * rise), mid = (steps * tread) / 2, slope = Math.atan2(rise, tread) * sg;
    for (const side of [-1, 1]) {
      const ox = Math.cos(yaw) * side * (width / 2 - 0.05), oz = -Math.sin(yaw) * side * (width / 2 - 0.05);
      const rail = this.mesh(new THREE.CylinderGeometry(0.022, 0.022, L, 10), s.metal, x + fx * mid + ox, y0 + sg * (steps * rise) / 2 + 0.95, z + fz * mid + oz);
      rail.rotation.set(0, yaw, 0); rail.rotateX(-Math.PI / 2 + slope);
      for (let i = 0; i < steps; i += 3) {
        const c = tread * (i + 0.5), base = y0 + sg * rise * (i + 1);
        this.mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.95, 8), s.metal, x + fx * c + ox, base + 0.475, z + fz * c + oz);
      }
    }
  }

  /** Tactile warning strip placed 50 cm before a descending flight. */
  tactile(x: number, z: number, yaw: number, width: number, mat: THREE.Material): void {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), cx = x - fx * 0.7, cz = z - fz * 0.7;
    this.mesh(new THREE.BoxGeometry(width, 0.012, 0.42), mat, cx, 0.006, cz, yaw);
    const n = Math.floor(width / 0.07), dots = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.014, 0.018, 0.008, 8), mat, n * 6), m = new THREE.Matrix4();
    for (let i = 0, q = 0; i < n; i++) for (let j = 0; j < 6; j++, q++) {
      const a = (i + 0.5) * 0.07 - width / 2, b = (j - 2.5) * 0.07;
      dots.setMatrixAt(q, m.makeTranslation(cx + Math.cos(yaw) * a + fx * b, 0.016, cz - Math.sin(yaw) * a + fz * b));
    }
    dots.receiveShadow = true; this.root.add(dots);
  }

  dispose(): void {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const q of Array.isArray(m.material) ? m.material : [m.material]) { (q as THREE.MeshStandardMaterial).map?.dispose(); q.dispose(); }
    });
    this.root.removeFromParent();
  }
}

export function randomStyle(r: Rnd): Style {
  const hsl = (h: number, s: number, l: number) => new THREE.Color().setHSL(h, s, l);
  const wallL = span(r, 0.32, 0.92), floorL = span(r, 0.14, 0.78), warm = span(r, 0.05, 0.14);
  const stepL = span(r, 0.18, 0.82), stepKind = pick(r, ['concrete', 'terrazzo', 'wood', 'plain', 'tiles'] as const);
  const stepMat = surface(stepKind, hsl(warm, span(r, 0, 0.3), stepL), r, 1, 0.8);
  const riserSame = r() < 0.45;
  return {
    wall: surface(pick(r, ['paint', 'paint', 'paint', 'concrete', 'brick', 'plain', 'tiles'] as const), hsl(r(), span(r, 0, 0.35), wallL), r, span(r, 1.4, 3)),
    floor: surface(pick(r, ['tiles', 'tiles', 'terrazzo', 'wood', 'carpet', 'concrete', 'plain'] as const), hsl(r() < 0.6 ? warm : r(), span(r, 0, 0.3), floorL), r, span(r, 1, 2.6), span(r, 0.35, 0.95), r() < 0.35),
    ceil: surface('paint', hsl(0.1, 0.05, span(r, 0.55, 0.95)), r, 2),
    door: surface(pick(r, ['wood', 'plain', 'paint'] as const), hsl(r() < 0.6 ? 0.07 : r(), span(r, 0.05, 0.55), span(r, 0.16, 0.8)), r, 1, 0.6),
    frame: new THREE.MeshStandardMaterial({ color: hsl(r(), 0.1, span(r, 0.12, 0.9)), roughness: 0.6 }),
    step: stepMat,
    riser: riserSame ? stepMat : surface('plain', hsl(warm, span(r, 0, 0.2), Math.max(0.08, Math.min(0.92, stepL + span(r, -0.4, 0.35)))), r, 1),
    nosing: r() < 0.55 ? new THREE.MeshStandardMaterial({ color: r() < 0.5 ? hsl(0.14, 0.85, 0.5) : hsl(0, 0, r() < 0.5 ? 0.06 : 0.92), roughness: 0.7 }) : null,
    trim: new THREE.MeshStandardMaterial({ color: hsl(warm, 0.1, span(r, 0.1, 0.85)), roughness: 0.7 }),
    metal: new THREE.MeshStandardMaterial({ color: hsl(0.6, 0.03, span(r, 0.25, 0.7)), roughness: 0.35, metalness: 0.7 }),
    glow: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  };
}
