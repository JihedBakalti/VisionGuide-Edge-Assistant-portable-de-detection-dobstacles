/** What is on the bench: parts, cables, undo history. Units are centimetres. */
export type PartType = 'esp32' | 'breadboard' | 'hcsr04' | 'led' | 'resistor' | 'buzzer' | 'vibrator';
export interface Part { id: string; type: PartType; x: number; z: number; rot: number; color?: string; ohms?: number; plugs?: Record<string, string | null> }
export interface Wire { id: string; a: string; b: string; color: string }
export interface CircuitData { parts: Part[]; wires: Wire[] }

export const PITCH = 0.254;
export const ESP_LEFT = ['3V3', 'EN', '36', '39', '34', '35', '32', '33', '25', '26', '27', '14', '12', 'GND.1', '13', '9', '10', '11', '5V'];
export const ESP_RIGHT = ['GND.2', '23', '22', 'TX', 'RX', '21', 'GND.3', '19', '18', '5', '17', '16', '4', '0', '2', '15', '8', '7', '6'];

/** Pins in part-local coordinates: x right, z towards the viewer, y = height of the contact. */
export const LEGS: Record<Exclude<PartType, 'breadboard'>, Record<string, [number, number, number]>> = {
  esp32: Object.fromEntries([
    ...ESP_LEFT.map((n, i) => [n, [-2.05, 0.95, (i - 9) * PITCH]]),
    ...ESP_RIGHT.map((n, i) => [n, [2.05, 0.95, (i - 9) * PITCH]]),
  ]) as Record<string, [number, number, number]>,
  hcsr04: { VCC: [-1.5 * PITCH, 0.35, 0.75], TRIG: [-0.5 * PITCH, 0.35, 0.75], ECHO: [0.5 * PITCH, 0.35, 0.75], GND: [1.5 * PITCH, 0.35, 0.75] },
  led: { A: [0, 0, 0], K: [PITCH, 0, 0] },
  resistor: { '1': [0, 0, 0], '2': [4 * PITCH, 0, 0] },
  buzzer: { '+': [0, 0, 0], '-': [3 * PITCH, 0, 0] },
  vibrator: { GND: [-PITCH, 0.3, 1.0], VCC: [0, 0.3, 1.0], IN: [PITCH, 0.3, 1.0] },
};
export const PLUGGABLE: readonly PartType[] = ['led', 'resistor', 'buzzer'];
export const BOARD_TOP = 0.86;
const rowsA = 'abcde', rowsF = 'fghij';

/** Every breadboard hole with its board-local position. */
export const HOLES: Map<string, [number, number]> = (() => {
  const m = new Map<string, [number, number]>();
  for (let n = 1; n <= 30; n++) {
    const x = (n - 15.5) * PITCH;
    [...rowsA].forEach((r, i) => m.set(`${r}${n}`, [x, -0.381 - (4 - i) * PITCH]));
    [...rowsF].forEach((r, i) => m.set(`${r}${n}`, [x, 0.381 + i * PITCH]));
  }
  for (let i = 1; i <= 25; i++) {
    const x = (i + Math.floor((i - 1) / 5) - 15) * PITCH;
    m.set(`t+${i}`, [x, -2.25]); m.set(`t-${i}`, [x, -1.996]); m.set(`b+${i}`, [x, 1.996]); m.set(`b-${i}`, [x, 2.25]);
  }
  return m;
})();

/** Holes that share the same metal strip. */
export function strip(hole: string): string {
  const m = /^([a-j])(\d+)$/.exec(hole);
  return m ? `${m[1] <= 'e' ? 'T' : 'B'}${m[2]}` : hole.slice(0, 2);
}

export const NAMES: Record<PartType, string> = { esp32: 'Carte ESP32', breadboard: "Plaque d'essai", hcsr04: 'Capteur HC-SR04', led: 'LED', resistor: 'Résistance', buzzer: 'Buzzer piézo', vibrator: 'Vibreur' };
const LED_FR: Record<string, string> = { green: 'verte', orange: 'orange', red: 'rouge' };
export function partName(p: Part): string {
  if (p.type === 'led') return `LED ${LED_FR[p.color ?? 'red']}`;
  if (p.type === 'resistor') return `Résistance ${(p.ohms ?? 220) >= 1000 ? (p.ohms ?? 0) / 1000 + ' kΩ' : p.ohms + ' Ω'}`;
  return NAMES[p.type];
}
export function terminalName(c: CircuitData, t: string): string {
  const [id, pin] = t.split(':'), p = c.parts.find((q) => q.id === id);
  if (!p) return t;
  if (p.type === 'breadboard') return /^[tb]/.test(pin) && /[+-]/.test(pin) ? `Rail ${pin[1] === '+' ? '+' : '−'} (${pin[0] === 't' ? 'haut' : 'bas'})` : `Trou ${pin}`;
  if (p.type === 'esp32') return pin.startsWith('GND') ? 'GND' : /^\d+$/.test(pin) ? `GPIO ${pin}` : pin === 'TX' ? 'TX (GPIO 1)' : pin === 'RX' ? 'RX (GPIO 3)' : pin;
  const leg = p.type === 'led' ? (pin === 'A' ? 'anode +' : 'cathode −') : p.type === 'resistor' ? `patte ${pin}` : pin;
  return `${partName(p)} · ${leg}`;
}

const RED = '#c8322b', BLACK = '#23282b', YELLOW = '#e0a92e', BLUE = '#2b6fb3', GREEN = '#2e8b57', ORANGE = '#e07b28', VIOLET = '#7a56a8', WHITE = '#e9ecec';
export const WIRE_COLORS = [RED, BLACK, YELLOW, BLUE, GREEN, ORANGE, VIOLET, WHITE];

/** Circuit described in the README: 220 ohm per LED, 1k/2k divider on ECHO, transistor module for the motor. */
export function reference(): CircuitData {
  const h = (s: string) => `bb:${s}`;
  const parts: Part[] = [
    { id: 'esp', type: 'esp32', x: -7.4, z: 0.6, rot: 0 },
    { id: 'bb', type: 'breadboard', x: 1.6, z: 1.6, rot: 0 },
    { id: 'sonar', type: 'hcsr04', x: 2.2, z: -4.2, rot: 0 },
    { id: 'vib', type: 'vibrator', x: 8.6, z: 0.4, rot: 0 },
    { id: 'led_v', type: 'led', color: 'green', x: 0, z: 0, rot: 0, plugs: { A: h('d5'), K: h('d6') } },
    { id: 'led_o', type: 'led', color: 'orange', x: 0, z: 0, rot: 0, plugs: { A: h('d11'), K: h('d12') } },
    { id: 'led_r', type: 'led', color: 'red', x: 0, z: 0, rot: 0, plugs: { A: h('d17'), K: h('d18') } },
    { id: 'r_v', type: 'resistor', ohms: 220, x: 0, z: 0, rot: 0, plugs: { '1': h('b1'), '2': h('b5') } },
    { id: 'r_o', type: 'resistor', ohms: 220, x: 0, z: 0, rot: 0, plugs: { '1': h('b7'), '2': h('b11') } },
    { id: 'r_r', type: 'resistor', ohms: 220, x: 0, z: 0, rot: 0, plugs: { '1': h('b13'), '2': h('b17') } },
    { id: 'buz', type: 'buzzer', x: 0, z: 0, rot: 0, plugs: { '+': h('g5'), '-': h('g8') } },
    { id: 'r_e1', type: 'resistor', ohms: 1000, x: 0, z: 0, rot: 0, plugs: { '1': h('g20'), '2': h('g24') } },
    { id: 'r_e2', type: 'resistor', ohms: 2000, x: 0, z: 0, rot: 0, plugs: { '1': h('i24'), '2': h('i28') } },
  ];
  const w: [string, string, string][] = [
    ['esp:5V', 'bb:b+1', RED], ['esp:GND.1', 'bb:b-1', BLACK], ['bb:b-25', 'bb:t-25', BLACK],
    ['sonar:VCC', 'bb:b+19', RED], ['sonar:GND', 'bb:t-20', BLACK], ['sonar:TRIG', 'esp:5', YELLOW], ['sonar:ECHO', 'bb:f20', BLUE],
    ['bb:j24', 'esp:18', BLUE], ['bb:j28', 'bb:b-22', BLACK],
    ['esp:26', 'bb:a1', GREEN], ['esp:27', 'bb:a7', ORANGE], ['esp:14', 'bb:a13', RED],
    ['bb:a6', 'bb:t-5', BLACK], ['bb:a12', 'bb:t-10', BLACK], ['bb:a18', 'bb:t-15', BLACK],
    ['esp:25', 'bb:j5', VIOLET], ['bb:j8', 'bb:b-7', BLACK],
    ['vib:VCC', 'bb:b+25', RED], ['vib:GND', 'bb:b-24', BLACK], ['vib:IN', 'esp:33', WHITE],
  ];
  return { parts, wires: w.map(([a, b, color], i) => ({ id: `w${i + 1}`, a, b, color })) };
}

/** Bare bench: all the parts are there, nothing is connected. */
export function unplugged(): CircuitData { const c = reference(); return { parts: c.parts, wires: [] }; }

export class Store {
  data: CircuitData;
  private past: string[] = []; private future: string[] = [];
  onChange: (() => void) | null = null;
  private static KEY = 'vg-bench-v1';

  constructor() {
    let d: CircuitData | null = null;
    try { d = JSON.parse(localStorage.getItem(Store.KEY) ?? 'null'); } catch { /* unreadable save: start clean */ }
    this.data = d && Array.isArray(d.parts) && d.parts.some((p) => p.type === 'esp32') ? d : reference();
  }
  /** Apply a change that can be undone. */
  edit(f: (d: CircuitData) => void): void {
    this.past.push(JSON.stringify(this.data)); if (this.past.length > 100) this.past.shift();
    this.future = []; f(this.data); this.commit();
  }
  commit(): void { localStorage.setItem(Store.KEY, JSON.stringify(this.data)); this.onChange?.(); }
  replace(d: CircuitData): void { this.edit(() => { this.data = d; }); }
  undo(): void { const s = this.past.pop(); if (s) { this.future.push(JSON.stringify(this.data)); this.data = JSON.parse(s); this.commit(); } }
  redo(): void { const s = this.future.pop(); if (s) { this.past.push(JSON.stringify(this.data)); this.data = JSON.parse(s); this.commit(); } }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  part(id: string): Part | undefined { return this.data.parts.find((p) => p.id === id); }
  freshId(prefix: string): string { let n = 1; const used = new Set([...this.data.parts, ...this.data.wires].map((p) => p.id)); while (used.has(prefix + n)) n++; return prefix + n; }
}

/** World position of a leg on a part that is not plugged. */
export function legAt(p: Part, leg: string): [number, number, number] {
  const [x, y, z] = LEGS[p.type as Exclude<PartType, 'breadboard'>][leg], a = (p.rot * Math.PI) / 2;
  return [p.x + x * Math.cos(a) + z * Math.sin(a), y, p.z - x * Math.sin(a) + z * Math.cos(a)];
}
export function holeAt(board: Part, hole: string): [number, number, number] {
  const [x, z] = HOLES.get(hole)!, a = (board.rot * Math.PI) / 2;
  return [board.x + x * Math.cos(a) + z * Math.sin(a), BOARD_TOP, board.z - x * Math.sin(a) + z * Math.cos(a)];
}
/** Plugged parts take their position from the hole of their first leg. */
export function settle(d: CircuitData): void {
  for (const p of d.parts) {
    if (!p.plugs) continue;
    const [leg, hole] = Object.entries(p.plugs)[0] ?? [];
    if (!leg || !hole) continue;
    const [bid, h] = hole.split(':'), b = d.parts.find((q) => q.id === bid);
    if (!b || !HOLES.has(h)) { p.plugs = undefined; continue; }
    const [x, , z] = holeAt(b, h); p.x = x; p.z = z;
  }
}
/** Try to plug a part whose legs hover over holes; returns null when it does not fit. */
export function snap(d: CircuitData, p: Part): Record<string, string> | null {
  for (const b of d.parts.filter((q) => q.type === 'breadboard')) {
    const plugs: Record<string, string> = {}, legs = Object.keys(LEGS[p.type as Exclude<PartType, 'breadboard'>]);
    const taken = new Set(d.parts.filter((q) => q !== p && q.plugs).flatMap((q) => Object.values(q.plugs!)));
    d.wires.forEach((w) => { taken.add(w.a); taken.add(w.b); });
    const nearest = (x: number, z: number, max: number) => {
      let best: string | null = null, bd = max;
      for (const h of HOLES.keys()) { const q = holeAt(b, h), k = Math.hypot(q[0] - x, q[2] - z); if (k < bd && !taken.has(`${b.id}:${h}`)) { bd = k; best = h; } }
      return best;
    };
    const [x0, , z0] = legAt(p, legs[0]), first = nearest(x0, z0, 0.3);
    if (!first) continue;
    const q = holeAt(b, first), dx = q[0] - x0, dz = q[2] - z0;
    let ok = true;
    for (const l of legs) { const [x, , z] = legAt(p, l), h = nearest(x + dx, z + dz, 0.07); if (!h) { ok = false; break; } plugs[l] = `${b.id}:${h}`; }
    if (ok) return plugs;
  }
  return null;
}
export function terminalAt(d: CircuitData, t: string): [number, number, number] | null {
  const [id, pin] = t.split(':'), p = d.parts.find((q) => q.id === id);
  if (!p) return null;
  if (p.type === 'breadboard') return HOLES.has(pin) ? holeAt(p, pin) : null;
  if (!LEGS[p.type][pin]) return null;
  const q = legAt(p, pin);
  return p.plugs ? [q[0], q[1] + BOARD_TOP, q[2]] : q;
}
