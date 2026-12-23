/**
 * Analytic scene geometry: every solid thing in the 3D world is also a box collider.
 * The same boxes answer three questions, so they can never disagree:
 *   - where the walker may go        (collision)
 *   - what the HC-SR04 would measure (sonar)
 *   - what the correct answer is     (ground truth used for training AND live scoring)
 */
export type Cls = 'floor' | 'ceil' | 'wall' | 'door' | 'stair' | 'person' | 'obstacle';

export interface Collider {
  cls: Cls;
  x: number; y: number; z: number;      // centre
  hx: number; hy: number; hz: number;   // half sizes
  cos: number; sin: number;             // yaw
  enabled: boolean;
}

export interface Pose {
  x: number; y: number; z: number;      // camera position
  floorY: number;                       // floor height under the walker
  yaw: number; pitch: number; roll: number;
  fov: number;                          // vertical = horizontal, square sensor (degrees)
}

export interface Hit { t: number; col: Collider; nx: number; ny: number; nz: number }

export const CLASSES = ['Voie libre', 'Escalier', 'Mur/Porte', 'Personne/Obstacle', 'AUTRE'] as const;
export const LIBRE = 0, ESCALIER = 1, MUR = 2, PERSONNE = 3, AUTRE = 4;

/** Alert ranges (m). They follow the distance ranges written in the cahier des charges. */
export const RANGE: Record<number, number> = { [ESCALIER]: 2.3, [MUR]: 1.5, [PERSONNE]: 2.3 };
/** Half width of the walking path (m). A wall counts only if the walker heads into it (> ~24 deg). */
export const PATH_HALF_WIDTH = 0.42, WALL_HALF_WIDTH = 0.3, WALL_HEADING = 0.4;
const MIN_RAYS = 6;

/** The rule is applied three times; where the verdicts differ, the situation is a transition zone. */
const LIMITS = {
  nominal: { width: 1, range: 1, heading: 0 },
  tight: { width: 0.62, range: 0.88, heading: 0.12 },
  loose: { width: 1.4, range: 1.12, heading: -0.12 },
};

export function collider(cls: Cls, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0): Collider {
  return { cls, x, y, z, hx: w / 2, hy: h / 2, hz: d / 2, cos: Math.cos(yaw), sin: Math.sin(yaw), enabled: true };
}

export function castRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, cols: Collider[], maxT: number): Hit | null {
  let best = maxT;
  let hit: Collider | null = null;
  let axis = 0, sign = 1;
  for (const c of cols) {
    if (!c.enabled) continue;
    const px = ox - c.x, py = oy - c.y, pz = oz - c.z;
    // world -> box frame (rotation by -yaw around y)
    const lx = px * c.cos - pz * c.sin, lz = px * c.sin + pz * c.cos;
    const rx = dx * c.cos - dz * c.sin, rz = dx * c.sin + dz * c.cos;
    let t0 = -Infinity, t1 = Infinity, a = 0, s = 1;
    const o = [lx, py, lz], r = [rx, dy, rz], h = [c.hx, c.hy, c.hz];
    let miss = false;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(r[i]) < 1e-9) {
        if (Math.abs(o[i]) > h[i]) { miss = true; break; }
        continue;
      }
      let near = (-h[i] - o[i]) / r[i], far = (h[i] - o[i]) / r[i];
      let sg = -1;
      if (near > far) { const q = near; near = far; far = q; sg = 1; }
      if (near > t0) { t0 = near; a = i; s = sg; }
      if (far < t1) t1 = far;
      if (t0 > t1) { miss = true; break; }
    }
    if (miss || t1 < 1e-4 || t0 < 1e-4) continue;
    if (t0 < best) { best = t0; hit = c; axis = a; sign = s; }
  }
  if (!hit) return null;
  const l = [0, 0, 0]; l[axis] = sign;
  return { t: best, col: hit, nx: l[0] * hit.cos + l[2] * hit.sin, ny: l[1], nz: -l[0] * hit.sin + l[2] * hit.cos };
}

/** Unit ray through normalised image coordinates (u right, v up, both in [-1, 1]). */
export function pixelRay(p: Pose, u: number, v: number): [number, number, number] {
  const k = Math.tan((p.fov * Math.PI) / 360);
  let x = u * k, y = v * k;
  const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
  [x, y] = [x * cr - y * sr, x * sr + y * cr];
  const n = Math.hypot(x, y, 1);
  x /= n; y /= n; let z = -1 / n;
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
  [y, z] = [y * cp - z * sp, y * sp + z * cp];
  const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
  return [x * cy + z * sy, y, -x * sy + z * cy];
}

function toLabel(c: Cls): number {
  if (c === 'stair') return ESCALIER;
  if (c === 'wall' || c === 'door') return MUR;
  if (c === 'person' || c === 'obstacle') return PERSONNE;
  return LIBRE;
}

export interface Truth {
  label: number;
  /** Second acceptable answer inside a transition zone (equals label when there is none). */
  alt: number;
  ambiguous: boolean;
  /** Forward distance of the labelled object (m), Infinity when the path is free. */
  distance: number;
}

const N_RAYS = 15;
interface Seen { label: number; forward: number; lateral: number; heading: number }

function verdict(seen: Seen[], k: { width: number; range: number; heading: number }): { label: number; distance: number } {
  const count = [0, 0, 0, 0], near = [Infinity, Infinity, Infinity, Infinity];
  for (const s of seen) {
    const wall = s.label === MUR;
    if (s.lateral > (wall ? WALL_HALF_WIDTH : PATH_HALF_WIDTH) * k.width || (wall && s.heading < WALL_HEADING + k.heading)) continue;
    count[s.label]++;
    if (s.forward < near[s.label]) near[s.label] = s.forward;
  }
  let label = LIBRE, best = Infinity;
  for (const c of [ESCALIER, PERSONNE, MUR]) {
    if (count[c] < MIN_RAYS || near[c] > RANGE[c] * k.range) continue;
    // a wall only wins over a person or stairs when it is clearly closer
    const d = near[c] + (c === MUR ? 0.25 : 0);
    if (d < best) { best = d; label = c; }
  }
  return { label, distance: label === LIBRE ? Infinity : near[label] };
}

/** First stair met by the feet, probing the ground like a cane would, and whether its edge is in the picture. */
function stairEdge(p: Pose, fx: number, fz: number, cols: Collider[]): { forward: number; lateral: number; visible: boolean } | null {
  for (let s = 0; s < 3; s += 0.05) for (const side of [0, 0.25, -0.25]) {
    const x = p.x + fx * s - fz * side, z = p.z + fz * s + fx * side, h = castRay(x, p.floorY + 1, z, 0, -1, 0, cols, 1.6);
    if (h?.col.cls !== 'stair') continue;
    const drop = p.y - p.floorY, dip = Math.atan2(drop, Math.max(s, 1e-3)) + p.pitch, inFrame = Math.abs(dip) < (p.fov * Math.PI) / 360 * 0.94;
    const d = Math.hypot(x - p.x, drop, z - p.z) || 1, o = castRay(p.x, p.y, p.z, (x - p.x) / d, (0.03 - drop) / d, (z - p.z) / d, cols, d - 0.2);
    return { forward: s, lateral: Math.abs(side), visible: inFrame && !o };
  }
  return null;
}

/** What a perfect observer would answer: the nearest hazard inside the walking path. */
export function groundTruth(p: Pose, cols: Collider[]): Truth {
  const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), seen: Seen[] = [];
  for (let i = 0; i < N_RAYS; i++) {
    for (let j = 0; j < N_RAYS; j++) {
      const [dx, dy, dz] = pixelRay(p, ((i + 0.5) / N_RAYS) * 2 - 1, ((j + 0.5) / N_RAYS) * 2 - 1);
      const h = castRay(p.x, p.y, p.z, dx, dy, dz, cols, 9);
      if (!h) continue;
      const label = toLabel(h.col.cls);
      if (label === LIBRE) continue;
      const rx = dx * h.t, rz = dz * h.t, height = p.y + dy * h.t - p.floorY, forward = rx * fx + rz * fz;
      if (height > 2.1 || forward < 0.05) continue;
      seen.push({ label, forward, lateral: Math.abs(rx * fz - rz * fx), heading: Math.abs(h.nx * fx + h.nz * fz) });
    }
  }
  // The danger of a staircase is its edge: going down, it is nearer than any visible step, and from
  // two metres the steps are still hidden below the landing while the edge itself is in the picture.
  const edge = stairEdge(p, fx, fz, cols);
  if (edge) {
    for (const q of seen) if (q.label === ESCALIER) q.forward = Math.min(q.forward, edge.forward);
    if (edge.visible) for (let i = 0; i < MIN_RAYS; i++) seen.push({ label: ESCALIER, forward: edge.forward, lateral: edge.lateral, heading: 1 });
  }
  const n = verdict(seen, LIMITS.nominal);
  const other = [verdict(seen, LIMITS.tight), verdict(seen, LIMITS.loose)].find((v) => v.label !== n.label);
  return { label: n.label, alt: other ? other.label : n.label, ambiguous: !!other, distance: n.distance };
}

/**
 * HC-SR04 model: 15 deg half-angle cone, 2-400 cm, first strong echo wins. Hard flat surfaces
 * act like mirrors for ultrasound, so a wall seen at a grazing angle returns nothing.
 * Returns the distance in cm, or 0 when no echo comes back.
 */
export function sonar(p: Pose, cols: Collider[], rnd: () => number): number {
  const s: Pose = { ...p, pitch: 0, roll: 0, fov: 30 };
  let best = Infinity;
  for (let ring = 0; ring < 4; ring++) {
    const n = ring === 0 ? 1 : ring * 6;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2, r = ring / 3;
      const [dx, dy, dz] = pixelRay(s, r * Math.cos(a), r * Math.sin(a));
      const h = castRay(p.x, p.y, p.z, dx, dy, dz, cols, 4.2);
      if (!h) continue;
      const incidence = Math.abs(dx * h.nx + dy * h.ny + dz * h.nz);
      const hard = h.col.cls === 'wall' || h.col.cls === 'door' || h.col.cls === 'floor' || h.col.cls === 'ceil';
      if (incidence < (hard ? 0.82 : 0.45)) continue;
      if (h.t < best) best = h.t;
    }
  }
  const cm = best * 100;
  if (!(cm <= 400)) return 0;
  const g = Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  return Math.max(2, Math.min(400, cm + g * (0.3 + cm * 0.004)));
}

/** Small seeded generator (mulberry32) so every dataset and demo run can be replayed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
