import * as THREE from 'three';
import { BOARD_TOP, ESP_LEFT, ESP_RIGHT, HOLES, LEGS, PITCH, Part } from './circuit';

const mat = (color: THREE.ColorRepresentation, roughness = 0.6, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const GOLD = mat(0xd6b25e, 0.3, 0.9), STEEL = mat(0xb9c0c4, 0.28, 0.9), BLACK = mat(0x1b1e20, 0.55), DARK = mat(0x0c0e0f, 0.4);

function box(p: THREE.Object3D, m: THREE.Material | THREE.Material[], w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.Mesh {
  const q = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); q.position.set(x, y, z); q.castShadow = q.receiveShadow = true; p.add(q); return q;
}
function cyl(p: THREE.Object3D, m: THREE.Material, r0: number, r1: number, h: number, x = 0, y = 0, z = 0, seg = 28): THREE.Mesh {
  const q = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, seg), m); q.position.set(x, y, z); q.castShadow = q.receiveShadow = true; p.add(q); return q;
}
function print(w: number, h: number, px: number, draw: (g: CanvasRenderingContext2D, W: number, H: number, k: number) => void): THREE.MeshStandardMaterial {
  const cv = document.createElement('canvas'); cv.width = Math.round(w * px); cv.height = Math.round(h * px);
  draw(cv.getContext('2d')!, cv.width, cv.height, px);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55 });
}
function top(p: THREE.Object3D, m: THREE.Material, w: number, d: number, y: number, x = 0, z = 0): THREE.Mesh {
  const q = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m); q.rotation.x = -Math.PI / 2; q.position.set(x, y, z); q.receiveShadow = true; p.add(q); return q;
}

/** Live parts of a component that react to the simulation. */
export interface Visual { root: THREE.Group; set?: (v: number, extra?: number) => void; tick?: (dt: number) => void; led?: Record<string, THREE.MeshStandardMaterial> }

function breadboard(): Visual {
  const g = new THREE.Group(), W = 8.3, D = 5.5;
  box(g, mat(0xe8e8e2, 0.7), W, BOARD_TOP - 0.02, D, 0, (BOARD_TOP - 0.02) / 2, 0);
  const face = print(W, D, 150, (c, w, h, k) => {
    c.fillStyle = '#ecece6'; c.fillRect(0, 0, w, h);
    const X = (x: number) => (x + W / 2) * k, Z = (z: number) => (z + D / 2) * k;
    c.fillStyle = '#dcdcd4'; c.fillRect(0, Z(-0.17), w, 0.34 * k);
    for (const [z, col] of [[-2.42, '#c8322b'], [-1.83, '#2b6fb3'], [1.83, '#c8322b'], [2.42, '#2b6fb3']] as const) { c.fillStyle = col; c.fillRect(X(-3.9), Z(z) - 1.5, 7.8 * k, 3); }
    c.fillStyle = '#767b7a'; c.font = `${0.15 * k}px "Atkinson Hyperlegible Mono Variable", monospace`; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let n = 1; n <= 30; n++) if (n === 1 || n % 5 === 0) for (const z of [-1.62, 1.62]) c.fillText(String(n), X((n - 15.5) * PITCH), Z(z));
    for (const r of 'abcdefghij') { const [, z] = HOLES.get(`${r}1`)!; for (const x of [-3.98, 3.98]) c.fillText(r, X(x), Z(z)); }
    c.font = `600 ${0.24 * k}px "Atkinson Hyperlegible Mono Variable", monospace`;
    for (const [s, z, col] of [['+', -2.25, '#c8322b'], ['−', -1.996, '#2b6fb3'], ['+', 1.996, '#c8322b'], ['−', 2.25, '#2b6fb3']] as const) { c.fillStyle = col; for (const x of [-3.98, 3.98]) c.fillText(s, X(x), Z(z)); }
  });
  top(g, face, W, D, BOARD_TOP);
  const holes = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.11, 0.11).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3a3d3d, roughness: 0.9 }), HOLES.size), m = new THREE.Matrix4();
  [...HOLES.values()].forEach(([x, z], i) => holes.setMatrixAt(i, m.makeTranslation(x, BOARD_TOP + 0.004, z)));
  g.add(holes);
  return { root: g };
}

function esp32(): Visual {
  const g = new THREE.Group(), L = 19 * PITCH + 0.5;
  // breakout base: one socket per pin, so jumpers plug straight in
  box(g, mat(0x23282c, 0.65), 5.6, 0.16, L + 0.9, 0, 0.28, 0);
  for (const x of [-2.45, 2.45]) for (const z of [-L / 2 - 0.15, L / 2 + 0.15]) cyl(g, STEEL, 0.17, 0.17, 0.2, x, 0.1, z);
  const silk = print(5.6, L + 0.9, 150, (c, w, h, k) => {
    c.fillStyle = '#23282c'; c.fillRect(0, 0, w, h); c.fillStyle = '#e8eceb'; c.textBaseline = 'middle';
    c.font = `600 ${0.19 * k}px "Atkinson Hyperlegible Mono Variable", monospace`;
    const row = (names: string[], x: number, align: CanvasTextAlign) => names.forEach((n, i) => {
      const t = n.startsWith('GND') ? 'GND' : n; c.textAlign = align;
      c.fillStyle = t === 'GND' ? '#9fb0b5' : t === '5V' || t === '3V3' ? '#ff8d80' : /^(6|7|8|9|10|11)$/.test(t) ? '#697276' : '#ffffff';
      c.fillText(t, x, (((i - 9) * PITCH) + (L + 0.9) / 2) * k);
    });
    row(ESP_LEFT, 0.5 * k, 'right'); row(ESP_RIGHT, w - 0.5 * k, 'left');
    c.fillStyle = '#8b979b'; c.textAlign = 'center'; c.font = `${0.17 * k}px "Atkinson Hyperlegible Next Variable", sans-serif`; c.fillText('ESP32 DevKitC V4', w / 2, h - 0.2 * k);
  });
  top(g, silk, 5.6, L + 0.9, 0.362);
  for (const s of [-1, 1]) {
    box(g, BLACK, 0.25, 0.58, 19 * PITCH, s * 2.05, 0.65, 0);
    const n = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.1, 0.1).rotateX(-Math.PI / 2), DARK, 19), m = new THREE.Matrix4();
    for (let i = 0; i < 19; i++) n.setMatrixAt(i, m.makeTranslation(s * 2.05, 0.942, (i - 9) * PITCH)); g.add(n);
    const pins = new THREE.InstancedMesh(new THREE.BoxGeometry(0.064, 0.7, 0.064), GOLD, 19);
    for (let i = 0; i < 19; i++) pins.setMatrixAt(i, m.makeTranslation(s * 1.27, 0.72, (i - 9) * PITCH)); g.add(pins);
    box(g, BLACK, 0.25, 0.25, 19 * PITCH, s * 1.27, 0.86, 0);
  }
  const B = new THREE.Group(); B.position.y = 1.0; g.add(B);
  box(B, mat(0x11161a, 0.45), 2.8, 0.16, 5.5, 0, 0.08, 0.05);
  box(B, mat(0x20262a, 0.5), 1.8, 0.09, 2.55, 0, 0.2, -1.5);
  const can = print(1.6, 1.7, 200, (c, w, h) => { c.fillStyle = '#c3c9cc'; c.fillRect(0, 0, w, h); c.fillStyle = '#30383c'; c.textAlign = 'center'; c.font = `600 ${w * 0.115}px "Atkinson Hyperlegible Next Variable", sans-serif`; c.fillText('ESP32-WROOM-32E', w / 2, h * 0.3); c.font = `${w * 0.085}px "Atkinson Hyperlegible Mono Variable", monospace`; c.fillText('virtuel · 240 MHz', w / 2, h * 0.5); c.fillText('520 Ko SRAM', w / 2, h * 0.63); c.fillText('4 Mo Flash', w / 2, h * 0.76); });
  box(B, STEEL, 1.6, 0.24, 1.7, 0, 0.36, -1.12); top(B, can, 1.6, 1.7, 0.485, 0, -1.12);
  const ant = new THREE.Group(); B.add(ant); for (let i = 0; i < 6; i++) box(ant, GOLD, 0.05, 0.01, 0.42, -0.65 + i * 0.26, 0.25, -2.46); for (let i = 0; i < 5; i++) box(ant, GOLD, 0.26, 0.01, 0.05, -0.52 + i * 0.26, 0.25, i % 2 ? -2.65 : -2.28);
  box(B, STEEL, 0.78, 0.28, 0.58, 0, 0.3, 2.62); box(B, DARK, 0.62, 0.16, 0.02, 0, 0.3, 2.915);
  box(B, BLACK, 0.5, 0.12, 0.5, -0.45, 0.22, 0.9); box(B, BLACK, 0.68, 0.16, 0.34, 0.55, 0.24, 0.7);
  for (const s of [-1, 1]) { box(B, STEEL, 0.36, 0.14, 0.36, s * 0.95, 0.23, 2.3); cyl(B, BLACK, 0.09, 0.09, 0.1, s * 0.95, 0.35, 2.3); }
  const lamp = (c: number, x: number) => { const m = new THREE.MeshStandardMaterial({ color: 0x4a4f52, emissive: c, emissiveIntensity: 0, roughness: 0.4 }); box(B, m, 0.16, 0.08, 0.09, x, 0.2, 1.55); return m; };
  const led = { power: lamp(0xff3b28, -0.55), tx: lamp(0x4aa3ff, 0.35), rx: lamp(0x35d27a, 0.65) };
  let tx = 0, rx = 0;
  return { root: g, led, set: (v, extra) => { if (extra === 1) tx = v; else if (extra === 2) rx = v; else led.power.emissiveIntensity = v ? 2.6 : 0; }, tick: (dt) => { tx = Math.max(0, tx - dt * 14); rx = Math.max(0, rx - dt * 14); led.tx.emissiveIntensity = tx * 4; led.rx.emissiveIntensity = rx * 4; } };
}

function hcsr04(): Visual {
  const g = new THREE.Group();
  const face = print(4.5, 2, 150, (c, w, h, k) => { c.fillStyle = '#1c5a8c'; c.fillRect(0, 0, w, h); c.fillStyle = '#f2f6f8'; c.textAlign = 'center'; c.font = `600 ${0.2 * k}px "Atkinson Hyperlegible Next Variable", sans-serif`; c.fillText('HC-SR04', w / 2, 0.3 * k); c.font = `${0.15 * k}px "Atkinson Hyperlegible Mono Variable", monospace`; ['Vcc', 'Trig', 'Echo', 'Gnd'].forEach((t, i) => { c.save(); c.translate(w / 2 + (i - 1.5) * PITCH * k, h - 0.42 * k); c.rotate(-Math.PI / 2); c.textBaseline = 'middle'; c.fillText(t, 0, 0); c.restore(); }); });
  const pcb = mat(0x1c5a8c, 0.5);
  box(g, [pcb, pcb, pcb, pcb, face, pcb], 4.5, 2, 0.16, 0, 1.5, 0);
  for (const s of [-1, 1]) {
    const can = cyl(g, STEEL, 0.8, 0.8, 1.2, s * 1.3, 1.5, 0.68, 40); can.rotation.x = Math.PI / 2;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.055, 12, 40), STEEL); ring.position.set(s * 1.3, 1.5, 1.28); g.add(ring);
    const mesh = print(1.4, 1.4, 90, (c, w, h) => { c.fillStyle = '#50585b'; c.fillRect(0, 0, w, h); c.fillStyle = '#16191a'; for (let y = 0; y < 18; y++) for (let x = 0; x < 18; x++) c.fillRect((x + (y % 2) * 0.5) * (w / 18), y * (h / 18), w / 30, h / 30); });
    const f = new THREE.Mesh(new THREE.CircleGeometry(0.72, 40), mesh); f.position.set(s * 1.3, 1.5, 1.283); g.add(f);
  }
  for (const [x, y, z] of Object.values(LEGS.hcsr04)) { box(g, GOLD, 0.064, 0.4, 0.064, x, 0.55, 0.12); box(g, GOLD, 0.064, 0.064, z - 0.1, x, y, z / 2 + 0.05); }
  box(g, BLACK, 4 * PITCH, 0.25, 0.25, 0, 0.62, 0.18);
  const rings = [0, 1, 2].map(() => { const m = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 48), new THREE.MeshBasicMaterial({ color: 0x2b6fb3, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })); m.position.set(-1.3, 1.5, 1.35); g.add(m); return m; });
  let on = 0, t = 0;
  return { root: g, set: (v) => { on = v; }, tick: (dt) => { t = (t + dt * 1.1) % 1; rings.forEach((m, i) => { const k = (t + i / 3) % 1; m.position.z = 1.35 + k * 5; m.scale.setScalar(0.8 + k * 1.5); (m.material as THREE.MeshBasicMaterial).opacity = on ? 0.45 * (1 - k) : 0; }); } };
}

const LED_HEX: Record<string, number> = { green: 0x22c55e, orange: 0xff8a1f, red: 0xff2d20 };
let glowTexture: THREE.Texture | null = null;
function glow(): THREE.Texture {
  if (glowTexture) return glowTexture;
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d')!, q = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.25, 'rgba(255,255,255,.42)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 128, 128);
  return (glowTexture = new THREE.CanvasTexture(cv));
}
function led(p: Part): Visual {
  const g = new THREE.Group(), c = LED_HEX[p.color ?? 'red'], H = 1.15, cx = PITCH / 2;
  for (const [i, x] of [0, PITCH].entries()) { box(g, STEEL, 0.05, H - 0.25 - (i ? 0.12 : 0), 0.05, x, (H - 0.25) / 2 + (i ? 0.06 : 0), 0); }
  const m = new THREE.MeshPhysicalMaterial({ color: c, emissive: c, emissiveIntensity: 0, roughness: 0.25, transparent: true, opacity: 0.86, clearcoat: 0.6 });
  cyl(g, m, 0.29, 0.29, 0.1, cx, H - 0.1, 0); cyl(g, m, 0.25, 0.25, 0.5, cx, H + 0.15, 0);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.25, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), m); dome.position.set(cx, H + 0.4, 0); g.add(dome);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(), color: c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })); halo.position.set(cx, H + 0.35, 0); halo.scale.setScalar(3.4); g.add(halo);
  const lamp = new THREE.PointLight(c, 0, 9, 1.6); lamp.position.set(cx, H + 0.9, 0); g.add(lamp);
  return { root: g, set: (mA, burnt) => {
    const k = burnt ? 0 : Math.min(1, Math.pow(mA / 8, 0.6));
    m.emissiveIntensity = k * 3.2; (halo.material as THREE.SpriteMaterial).opacity = k * 0.85; lamp.intensity = k * 14; m.color.setHex(burnt ? 0x2a2320 : c).multiplyScalar(burnt ? 1 : 0.42 + 0.58 * k); m.opacity = burnt ? 1 : 0.86;
  } };
}

const BANDS = [0x111111, 0x6b3f1d, 0xc8322b, 0xe07b28, 0xe5c52c, 0x2e8b57, 0x2b6fb3, 0x7a56a8, 0x8b8b8b, 0xf2f2f2];
function resistor(p: Part): Visual {
  const g = new THREE.Group(), L = 4 * PITCH, y = 0.42, body = mat(0xd9c39a, 0.55);
  for (const x of [0, L]) box(g, STEEL, 0.05, y, 0.05, x, y / 2, 0);
  const wire = cyl(g, STEEL, 0.025, 0.025, L, L / 2, y, 0, 8); wire.rotation.z = Math.PI / 2;
  const b = cyl(g, body, 0.1, 0.1, 0.62, L / 2, y, 0, 20); b.rotation.z = Math.PI / 2;
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.125, 18, 12), body); e.position.set(L / 2 + s * 0.25, y, 0); e.scale.set(0.8, 1, 1); e.castShadow = true; g.add(e); }
  const s = String(p.ohms ?? 220), cols = [Number(s[0]), Number(s[1] ?? 0), s.length - 2];
  [...cols.map((c) => BANDS[c]), 0xb8913a].forEach((c, i) => { const q = cyl(g, mat(c, 0.5), 0.128 - (i > 0 && i < 3 ? 0.022 : 0), 0.128 - (i > 0 && i < 3 ? 0.022 : 0), 0.055, L / 2 - 0.24 + i * 0.15 + (i === 3 ? 0.04 : 0), y, 0, 20); q.rotation.z = Math.PI / 2; });
  return { root: g };
}

function buzzer(): Visual {
  const g = new THREE.Group(), cx = 1.5 * PITCH;
  for (const x of [0, 3 * PITCH]) box(g, STEEL, 0.06, 0.3, 0.06, x, 0.15, 0);
  cyl(g, BLACK, 0.6, 0.6, 0.9, cx, 0.62, 0, 40); cyl(g, DARK, 0.13, 0.13, 0.01, cx, 1.075, 0);
  const l = print(0.5, 0.3, 120, (c, w, h) => { c.fillStyle = '#1b1e20'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.font = `600 ${h * 0.9}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('+', w / 2, h / 2); }); top(g, l, 0.3, 0.2, 1.074, cx - 0.36, 0);
  const rings = [0, 1, 2].map(() => { const m = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2f3b40, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })); m.position.set(cx, 1.12, 0); g.add(m); return m; });
  let vol = 0, hz = 0, t = 0;
  return { root: g, set: (v, f) => { vol = v; hz = f ?? 0; }, tick: (dt) => { t = (t + dt * (1.2 + hz / 1400)) % 1; rings.forEach((m, i) => { const k = (t + i / 3) % 1; m.scale.setScalar(0.3 + k * 2); m.position.y = 1.12 + k * 0.9; (m.material as THREE.MeshBasicMaterial).opacity = vol * 0.6 * (1 - k); }); } };
}

function vibrator(): Visual {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const face = print(2.4, 2, 150, (c, w, h, k) => { c.fillStyle = '#7c2230'; c.fillRect(0, 0, w, h); c.fillStyle = '#f6eeee'; c.font = `600 ${0.17 * k}px "Atkinson Hyperlegible Mono Variable", monospace`; c.textAlign = 'center'; ['GND', 'VCC', 'IN'].forEach((t, i) => c.fillText(t, w / 2 + (i - 1) * PITCH * k * 1.35, h - 0.36 * k)); c.font = `${0.17 * k}px "Atkinson Hyperlegible Next Variable", sans-serif`; c.fillText('VIBREUR', w / 2, 0.24 * k); });
  const pcb = mat(0x7c2230, 0.5); box(body, pcb, 2.4, 0.16, 2, 0, 0.28, 0); top(body, face, 2.4, 2, 0.362);
  cyl(body, STEEL, 0.5, 0.5, 0.27, 0, 0.5, -0.12, 40); cyl(body, GOLD, 0.2, 0.2, 0.005, 0, 0.637, -0.12); box(body, BLACK, 0.3, 0.12, 0.16, 0.85, 0.42, -0.1); box(body, BLACK, 0.2, 0.1, 0.12, -0.85, 0.41, 0);
  box(g, BLACK, 3 * PITCH, 0.24, 0.24, 0, 0.42, 0.82);
  for (const [x, y, z] of Object.values(LEGS.vibrator)) box(g, GOLD, 0.064, 0.064, 0.5, x, y + 0.08, z + 0.05);
  let on = 0, t = 0;
  return { root: g, set: (v) => { on = v; }, tick: (dt) => { t += dt; body.position.set(on * Math.sin(t * 190) * 0.05, 0, on * Math.cos(t * 230) * 0.04); } };
}

export function visual(p: Part): Visual {
  switch (p.type) {
    case 'breadboard': return breadboard();
    case 'esp32': return esp32();
    case 'hcsr04': return hcsr04();
    case 'led': return led(p);
    case 'resistor': return resistor(p);
    case 'buzzer': return buzzer();
    case 'vibrator': return vibrator();
  }
}

/** The PC of the project, seen as the gateway: its screen shows what is being sent. */
export function laptop(): { root: THREE.Group; screen: HTMLCanvasElement; texture: THREE.CanvasTexture; port: THREE.Vector3 } {
  const g = new THREE.Group(), body = mat(0x9ea6aa, 0.42, 0.6), W = 21, D = 13;
  box(g, body, W, 0.9, D, 0, 0.45, 0); box(g, mat(0x2a2f32, 0.8), W - 2, 0.04, 5.6, 0, 0.92, -1.9); box(g, mat(0x8a9397, 0.4, 0.5), 6, 0.03, 3.4, 0, 0.915, 4);
  const keys = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.12, 0.85), mat(0x3a4145, 0.7), 70), m = new THREE.Matrix4();
  for (let r = 0; r < 5; r++) for (let c = 0; c < 14; c++) keys.setMatrixAt(r * 14 + c, m.makeTranslation((c - 6.5) * 1.3, 0.98, -4.1 + r * 1.08)); g.add(keys);
  const lid = new THREE.Group(); lid.position.set(0, 0.9, -D / 2); lid.rotation.x = -0.24; g.add(lid);
  box(lid, body, W, 13, 0.45, 0, 6.5, 0); box(lid, DARK, W - 0.6, 12.2, 0.05, 0, 6.6, 0.24);
  const screen = document.createElement('canvas'); screen.width = 960; screen.height = 540;
  const texture = new THREE.CanvasTexture(screen); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  const s = new THREE.Mesh(new THREE.PlaneGeometry(W - 1.3, 11), new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })); s.position.set(0, 6.7, 0.275); lid.add(s);
  return { root: g, screen, texture, port: new THREE.Vector3(-W / 2, 0.45, 2.5) };
}
