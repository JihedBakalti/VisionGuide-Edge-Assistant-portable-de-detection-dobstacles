import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { keepClicks } from '../ui/dom';
import { BOARD_TOP, HOLES, PLUGGABLE, Part, Store, WIRE_COLORS, Wire, partName, settle, snap, strip, terminalAt, terminalName } from './circuit';
import { Visual, laptop, visual } from './meshes';

export interface Issue { level: string; text: string; part: string | null }
export interface Io { led: Record<string, number>; buzzer: Record<string, { hz: number; volume: number }>; vibrator: Record<string, number>; burnt: string[]; pins: Record<string, [number, number, number, number]>; amps: number }
type Selection = { kind: 'part' | 'wire'; id: string } | null;

const UP = new THREE.Vector3(0, 1, 0);
class WirePath extends THREE.CubicBezierCurve3 {}

/** The electronics bench: 3D parts, breadboard, cables you plug and unplug, and the USB link to the PC. */
export class Bench {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.5, 400);
  readonly controls: OrbitControls;
  readonly pc = laptop();
  selection: Selection = null;
  /** False while the bench is only a small window: clicks then belong to the page. */
  enabled = true;
  /** Cables out of the way, to look at the chip. */
  bare = false;
  onSelect: (() => void) | null = null;
  onHint: ((text: string, x: number, y: number) => void) | null = null;
  /** Set whenever something moved, so the shadow map is only redrawn when needed. */
  stale = true;
  issues: Issue[] = [];
  readonly badges: HTMLElement;

  private visuals = new Map<string, { key: string; v: Visual }>();
  private wires = new Map<string, { key: string; g: THREE.Group; m: THREE.MeshStandardMaterial }>();
  private terminals: { id: string; p: THREE.Vector3; busy: string | null }[] = [];
  private ring: THREE.Mesh; private ringB: THREE.Mesh; private net: THREE.InstancedMesh; private box = new THREE.Box3Helper(new THREE.Box3(), 0x0b0c12);
  private ghost: THREE.Mesh | null = null;
  private from: string | null = null; private armed = false; private regrab: Wire | null = null;
  private drag: { part: Part; dx: number; dz: number; moved: boolean; start: string } | null = null;
  private down = { x: 0, y: 0, t: 0 };
  private hover: string | null = null;
  private mouse = new THREE.Vector2(); private pointer = { x: -1, y: -1, inside: false };
  private ray = new THREE.Raycaster();
  private usb: THREE.Mesh | null = null; private usbPath: THREE.CatmullRomCurve3 | null = null; private usbKey = '';
  private pulses: { mesh: THREE.Mesh; t: number; speed: number; dir: 1 | -1 }[] = [];
  private pulseGeo = new THREE.SphereGeometry(0.34, 16, 12);
  private highlight: [string, string] | null = null;
  private flight: { p: THREE.Vector3; t: THREE.Vector3 } | null = null;
  private color = 2;

  constructor(readonly store: Store, readonly pane: HTMLElement) {
    this.scene.background = new THREE.Color(0xd3d0c8);
    this.scene.fog = new THREE.Fog(0xd3d0c8, 80, 170);
    const table = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xaaa79f, roughness: 0.95 })); table.position.y = -0.12; table.receiveShadow = true; this.scene.add(table);
    this.scene.add(this.mat(), this.guide());
    const sun = new THREE.DirectionalLight(0xffffff, 2.1); sun.position.set(-14, 30, 16); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 4;
    const c = sun.shadow.camera; c.left = -34; c.right = 20; c.top = 24; c.bottom = -20; c.near = 5; c.far = 80; sun.shadow.normalBias = 0.02; sun.shadow.bias = -0.0004;
    this.scene.add(sun, new THREE.HemisphereLight(0xffffff, 0xc4c0b6, 0.7));
    this.pc.root.position.set(-27.5, -0.1, -7.5); this.pc.root.rotation.y = 0.42; this.scene.add(this.pc.root);

    const ringMat = (color: number) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.035, 10, 32).rotateX(Math.PI / 2), ringMat(0x0b0c12)); this.ring.renderOrder = 10; this.ring.visible = false;
    this.ringB = this.ring.clone(); (this.ringB as THREE.Mesh).material = ringMat(0xcf2a1b);
    this.net = new THREE.InstancedMesh(new THREE.CircleGeometry(0.09, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffc400 }), 60); this.net.count = 0; this.net.frustumCulled = false;
    this.box.visible = false; this.scene.add(this.ring, this.ringB, this.net, this.box);

    keepClicks(pane); this.controls = new OrbitControls(this.camera, pane);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.12, minDistance: 9, maxDistance: 75, maxPolarAngle: 1.45, zoomToCursor: true });
    this.view('trois-quarts', true);
    this.badges = document.createElement('div'); this.badges.className = 'badges'; pane.appendChild(this.badges);
    pane.addEventListener('pointerdown', (e) => this.onDown(e), { capture: true });
    pane.addEventListener('pointermove', (e) => this.onMove(e));
    pane.addEventListener('pointerleave', () => { this.pointer.inside = false; this.hover = null; this.onHint?.('', 0, 0); });
    window.addEventListener('pointerup', (e) => this.onUp(e));
    this.controls.addEventListener('start', () => { this.flight = null; });
    this.sync();
  }

  /** Work surface: a stone slab with a 1 cm grid. */
  private mat(): THREE.Object3D {
    const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 1366; const g = cv.getContext('2d')!;
    g.fillStyle = '#918e86'; g.fillRect(0, 0, 2048, 1366); const cm = 2048 / 33;
    for (let i = 0; i < 9000; i++) { const v = Math.random(); g.fillStyle = v > 0.5 ? 'rgba(255,255,255,.07)' : 'rgba(40,36,28,.07)'; g.fillRect(Math.random() * 2048, Math.random() * 1366, 2 + v * 3, 2 + v * 3); }
    g.strokeStyle = 'rgba(11,12,18,.16)'; for (let i = 0; i <= 33; i++) { g.lineWidth = i % 5 ? 1 : 2.6; g.beginPath(); g.moveTo(i * cm, 0); g.lineTo(i * cm, 1366); g.stroke(); }
    for (let i = 0; i <= 22; i++) { g.lineWidth = i % 5 ? 1 : 2.6; g.beginPath(); g.moveTo(0, i * cm); g.lineTo(2048, i * cm); g.stroke(); }
    g.fillStyle = 'rgba(11,12,18,.62)'; g.font = '30px "Atkinson Hyperlegible Next Variable", sans-serif'; g.textAlign = 'right'; g.fillText('un carreau = 1 cm', 2048 - 30, 1366 - 26);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
    const side = new THREE.MeshStandardMaterial({ color: 0x7f7c74, roughness: 0.9 }), top = new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(33, 0.12, 22), [side, side, top, side, side, side]); m.position.set(0.6, -0.06, -0.4); m.receiveShadow = true; return m;
  }
  /** Tactile paving from the PC to the board: ribs to follow, then domes where the board begins. */
  private guide(): THREE.Object3D {
    const g = new THREE.Group(), yellow = new THREE.MeshStandardMaterial({ color: 0xf8b200, roughness: 0.7 }), slab = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.1, 5.2), yellow); slab.receiveShadow = true; g.add(slab);
    const ribs = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.2, 2.3, 4, 12).rotateZ(Math.PI / 2).scale(1, 0.62, 1), yellow, 12), m = new THREE.Matrix4(); let n = 0;
    for (let x = 0; x < 3; x++) for (let z = 0; z < 4; z++) ribs.setMatrixAt(n++, m.makeTranslation(-4.75 + x * 3.05, 0.06, -1.86 + z * 1.24)); ribs.castShadow = ribs.receiveShadow = true;
    const domes = new THREE.InstancedMesh(new THREE.SphereGeometry(0.3, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.55, 1), yellow, 15); n = 0;
    for (let x = 0; x < 3; x++) for (let z = 0; z < 5; z++) domes.setMatrixAt(n++, m.makeTranslation(3.95 + x * 0.95, 0.05, -2.0 + z * 1.0)); domes.castShadow = domes.receiveShadow = true;
    g.add(ribs, domes); g.position.set(-15.4, 0.03, 0.4); return g;
  }

  view(name: 'trois-quarts' | 'dessus' | 'face' | 'pc' | 'puce', now = false, aspect = this.camera.aspect): void {
    const V: Record<string, [number[], number[]]> = {
      'trois-quarts': [[2.2, 23, 25], [0.6, 0, 0]], dessus: [[0.6, 36, 0.05], [0.6, 0, 0]], face: [[1, 7, 27], [1, 1, -0.5]], pc: [[-14, 27, 34], [-20.5, 3.5, -3.5]], puce: [[-6.9, 11.2, 4.4], [-7.4, 1.2, -0.35]],
    };
    const [p, t] = V[name], f = { p: new THREE.Vector3(...(p as [number, number, number])), t: new THREE.Vector3(...(t as [number, number, number])) };
    // on a narrow pane, look from higher up and step back just enough to keep every part in view
    const a = Math.max(0.4, aspect), narrow = a < 1.15 && name === 'trois-quarts';
    if (narrow) { f.t.set(0.1, 0, -0.4); f.p.set(0.9, 30, 17); }
    const need = (name === 'pc' ? 41 : name === 'puce' ? 5.8 : 22.5) / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * a), d = f.p.distanceTo(f.t); if (need > d) f.p.sub(f.t).multiplyScalar(need / d).add(f.t);
    if (now) { this.camera.position.copy(f.p); this.controls.target.copy(f.t); this.controls.update(); } else this.flight = f;
  }

  // ------------------------------------------------------------ model -> scene
  sync(): void {
    const d = this.store.data; settle(d);
    const alive = new Set(d.parts.map((p) => p.id));
    for (const [id, e] of this.visuals) if (!alive.has(id)) { this.drop(e.v.root); this.visuals.delete(id); }
    for (const p of d.parts) {
      const key = `${p.type}/${p.color ?? ''}/${p.ohms ?? ''}`; let e = this.visuals.get(p.id);
      if (!e || e.key !== key) { if (e) this.drop(e.v.root); e = { key, v: visual(p) }; e.v.root.userData.part = p.id; this.visuals.set(p.id, e); this.scene.add(e.v.root); }
      e.v.root.position.set(p.x, p.plugs ? BOARD_TOP : 0, p.z); e.v.root.rotation.y = (p.rot * Math.PI) / 2;
    }
    const wid = new Set(d.wires.map((w) => w.id));
    for (const [id, e] of this.wires) if (!wid.has(id)) { this.drop(e.g); this.wires.delete(id); }
    for (const w of [...d.wires]) {
      const a = terminalAt(d, w.a), b = terminalAt(d, w.b);
      if (!a || !b) { d.wires.splice(d.wires.indexOf(w), 1); continue; }
      const key = [...a, ...b, w.color].map((v) => (typeof v === 'number' ? v.toFixed(3) : v)).join();
      const old = this.wires.get(w.id); if (old?.key === key) continue;
      if (old) this.drop(old.g);
      this.wires.set(w.id, { key, ...this.cable(w, new THREE.Vector3(...a), new THREE.Vector3(...b)) });
    }
    this.collect(); this.routeUsb(); this.select(this.selection); this.stale = true;
  }
  private drop(o: THREE.Object3D): void { this.scene.remove(o); o.traverse((m) => { const q = m as THREE.Mesh; if (q.isMesh) q.geometry.dispose(); }); }

  private exit(t: string): THREE.Vector3 {
    const p = this.store.part(t.split(':')[0]);
    if (p?.type === 'hcsr04' || p?.type === 'vibrator') return new THREE.Vector3(0, 0.12, 1).applyAxisAngle(UP, (p.rot * Math.PI) / 2).normalize();
    return UP.clone();
  }
  private path(a: THREE.Vector3, b: THREE.Vector3, ea: THREE.Vector3, eb: THREE.Vector3, salt: number): WirePath {
    const L = a.distanceTo(b), h = Math.min(5.2, 1.3 + L * 0.34) + salt * 0.7, side = new THREE.Vector3().subVectors(b, a).cross(UP).normalize().multiplyScalar((salt - 0.5) * Math.min(1.6, L * 0.16));
    const lift = (e: THREE.Vector3, p: THREE.Vector3) => { const q = p.clone().addScaledVector(e, h).add(side); if (e.y < 0.9) q.y += h * 0.55; return q; };
    return new WirePath(a, lift(ea, a), lift(eb, b), b);
  }
  private cable(w: Wire, a: THREE.Vector3, b: THREE.Vector3): { g: THREE.Group; m: THREE.MeshStandardMaterial } {
    const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: w.color, roughness: 0.42, emissive: w.color, emissiveIntensity: 0 });
    const ea = this.exit(w.a), eb = this.exit(w.b), n = Number(w.id.replace(/\D/g, '')) || 1, salt = (n * 0.618) % 1, H = 0.95;
    const A = a.clone().addScaledVector(ea, H), B = b.clone().addScaledVector(eb, H), curve = this.path(A, B, ea, eb, salt);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.068, 8), m); tube.castShadow = true; g.add(tube);
    const shell = new THREE.MeshStandardMaterial({ color: 0x1f2325, roughness: 0.5 });
    for (const [p, e] of [[a, ea], [b, eb]] as const) {
      const q = new THREE.Mesh(new THREE.BoxGeometry(0.2, H, 0.2), shell); q.position.copy(p).addScaledVector(e, H / 2 + 0.03); q.quaternion.setFromUnitVectors(UP, e); q.castShadow = true; g.add(q);
      const r = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.14, 8), m); r.position.copy(p).addScaledVector(e, H + 0.07); r.quaternion.setFromUnitVectors(UP, e); g.add(r);
    }
    g.userData.wire = w.id; this.scene.add(g); return { g, m };
  }
  private collect(): void {
    const d = this.store.data, busy = new Map<string, string>();
    d.wires.forEach((w) => { busy.set(w.a, w.id); busy.set(w.b, w.id); });
    d.parts.forEach((p) => { if (p.plugs) Object.values(p.plugs).forEach((h) => h && busy.set(h, `#${p.id}`)); });
    this.terminals = [];
    for (const p of d.parts) {
      const names = p.type === 'breadboard' ? [...HOLES.keys()] : p.plugs ? [] : Object.keys((visualLegs as Record<string, object>)[p.type]);
      for (const n of names) { const id = `${p.id}:${n}`, q = terminalAt(d, id)!; this.terminals.push({ id, p: new THREE.Vector3(...q), busy: busy.get(id) ?? null }); }
    }
  }
  private routeUsb(): void {
    const esp = this.store.data.parts.find((p) => p.type === 'esp32'); if (!esp) return;
    const key = `${esp.x},${esp.z},${esp.rot}`; if (key === this.usbKey) return; this.usbKey = key;
    if (this.usb) this.drop(this.usb);
    const dir = new THREE.Vector3(0, 0, 1).applyAxisAngle(UP, (esp.rot * Math.PI) / 2), end = new THREE.Vector3(esp.x, 1.3, esp.z).addScaledVector(dir, 2.95);
    const start = this.pc.port.clone().setX(-this.pc.port.x).applyAxisAngle(UP, this.pc.root.rotation.y).add(this.pc.root.position), out = new THREE.Vector3(1, 0, 0).applyAxisAngle(UP, this.pc.root.rotation.y);
    this.usbPath = new THREE.CatmullRomCurve3([start, start.clone().addScaledVector(out, 2.2).setY(0.25), start.clone().lerp(end, 0.55).add(new THREE.Vector3(0, 0, 4.5)).setY(0.15), end.clone().addScaledVector(dir, 3.4).setY(0.35), end.clone().addScaledVector(dir, 1.5), end], false, 'centripetal');
    this.usb = new THREE.Mesh(new THREE.TubeGeometry(this.usbPath, 90, 0.19, 10), new THREE.MeshStandardMaterial({ color: 0x2a3033, roughness: 0.55 })); this.usb.castShadow = true;
    for (const [p, e] of [[end.clone().addScaledVector(dir, 0.75), dir], [start.clone().addScaledVector(out, 0.7), out]] as const) { const q = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.62, 1.6), new THREE.MeshStandardMaterial({ color: 0x1c2123, roughness: 0.5 })); q.position.copy(p); q.lookAt(p.clone().add(e)); q.castShadow = true; this.usb.add(q); }
    this.scene.add(this.usb);
  }

  // ------------------------------------------------------------ pointer
  private locate(e: PointerEvent): void { const r = this.pane.getBoundingClientRect(); this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top, inside: true }; this.mouse.set((this.pointer.x / r.width) * 2 - 1, 1 - (this.pointer.y / r.height) * 2); }
  private nearest(max = 13): (typeof this.terminals)[number] | null {
    const w = this.pane.clientWidth / 2, h = this.pane.clientHeight / 2, v = new THREE.Vector3(); let best = null, bd = max;
    for (const t of this.terminals) { v.copy(t.p).project(this.camera); if (v.z > 1) continue; const k = Math.hypot((v.x + 1) * w - this.pointer.x, (1 - v.y) * h - this.pointer.y); if (k < bd) { bd = k; best = t; } }
    return best;
  }
  private pick(): { part?: string; wire?: string; distance: number; point: THREE.Vector3 } | null {
    this.ray.setFromCamera(this.mouse, this.camera);
    const roots = [...[...this.visuals.values()].map((e) => e.v.root), ...[...this.wires.values()].map((e) => e.g)];
    for (const h of this.ray.intersectObjects(roots, true)) {
      if ((h.object as THREE.Sprite).isSprite || ((h.object as THREE.Mesh).material as THREE.Material)?.depthWrite === false) continue;
      for (let o: THREE.Object3D | null = h.object; o; o = o.parent) if (o.userData.part || o.userData.wire) return { part: o.userData.part, wire: o.userData.wire, distance: h.distance, point: h.point };
    }
    return null;
  }
  /** The terminal under the pointer, unless something solid stands in front of it. */
  private aim(): (typeof this.terminals)[number] | null {
    const t = this.nearest(this.from ? 18 : 12); if (this.from) return t;
    const hit = this.pick();
    if (hit?.wire) {                                       // the plastic housing at the end of a cable is a handle for that end
      const w = this.store.data.wires.find((q) => q.id === hit.wire)!, ends = this.terminals.filter((q) => q.id === w.a || q.id === w.b).sort((a, b) => a.p.distanceTo(hit.point) - b.p.distanceTo(hit.point));
      if (ends[0]?.p.distanceTo(hit.point) < 1.25) return ends[0];
    }
    return t && hit?.part && hit.part !== t.id.split(':')[0] && hit.distance < t.p.distanceTo(this.camera.position) - 0.4 ? null : t;
  }
  private ground(): THREE.Vector3 | null { this.ray.setFromCamera(this.mouse, this.camera); return this.ray.ray.intersectPlane(new THREE.Plane(UP, 0), new THREE.Vector3()); }

  private onDown(e: PointerEvent): void {
    if (!this.enabled || e.button !== 0 || e.target !== this.pane) return;
    this.locate(e); this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
    const t = this.aim();
    if (this.from) {                                       // second click of a click-click connection
      if (t) this.connect(t.id); else this.cancel();
      this.controls.enabled = false; return;
    }
    if (t && !t.busy?.startsWith('#')) {
      this.controls.enabled = false;
      const w = t.busy ? this.store.data.wires.find((q) => q.id === t.busy) : undefined;
      if (w) { this.regrab = w; this.from = w.a === t.id ? w.b : w.a; const e2 = this.wires.get(w.id); if (e2) e2.g.visible = false; } else this.from = t.id;
      this.select(w ? { kind: 'wire', id: w.id } : null); return;
    }
    const hit = this.pick();
    if (hit?.wire) { this.controls.enabled = false; this.select({ kind: 'wire', id: hit.wire }); return; }
    if (hit?.part) {
      const part = this.store.part(hit.part)!, g = this.ground(); this.controls.enabled = false; this.select({ kind: 'part', id: part.id });
      if (g) this.drag = { part, dx: part.x - g.x, dz: part.z - g.z, moved: false, start: JSON.stringify(this.store.data) };
      return;
    }
    this.select(null);
  }
  private onMove(e: PointerEvent): void {
    if (!this.enabled) return; this.locate(e);
    if (this.drag) {
      if (!this.drag.moved && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 4) return;
      const g = this.ground(); if (!g) return;
      const p = this.drag.part; this.drag.moved = true; p.plugs = undefined;
      p.x = THREE.MathUtils.clamp(g.x + this.drag.dx, -15, 16); p.z = THREE.MathUtils.clamp(g.z + this.drag.dz, -11, 10);
      this.sync(); return;
    }
    const t = this.aim(); this.hover = t?.id ?? null;
    if (!t) { const h = this.from ? null : this.pick(), p = h?.part ? this.store.part(h.part) : null; this.pane.style.cursor = h ? 'grab' : ''; this.onHint?.(p && p.type !== 'breadboard' ? partName(p) : '', this.pointer.x, this.pointer.y); return; }
    this.pane.style.cursor = t.busy?.startsWith('#') ? 'not-allowed' : 'crosshair';
    const busy = t.busy?.startsWith('#') ? ` · occupé par ${partName(this.store.part(t.busy.slice(1))!)}` : t.busy && !this.from ? ' · tirer pour débrancher' : '';
    this.onHint?.(terminalName(this.store.data, t.id) + busy, this.pointer.x, this.pointer.y);
  }
  private onUp(e: PointerEvent): void {
    this.controls.enabled = this.enabled;
    if (this.drag) {
      const { part, moved, start } = this.drag; this.drag = null;
      if (moved) {
        if (PLUGGABLE.includes(part.type)) { const s = snap(this.store.data, part); if (s) part.plugs = s; }
        const after = JSON.stringify(this.store.data); this.store.data = JSON.parse(start); this.store.edit((d) => Object.assign(d, JSON.parse(after)));
      }
      return;
    }
    if (!this.from || this.armed) { if (this.armed && !this.from) this.armed = false; return; }
    if (e.target instanceof Node && this.pane.contains(e.target)) this.locate(e);
    const t = this.nearest(18), still = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 6;
    if (still && !this.regrab && t?.id === this.from) { this.armed = true; return; }   // a simple click: wait for the second one
    if (still && this.regrab) { this.cancel(); return; }
    if (t && t.id !== this.from) this.connect(t.id); else if (this.regrab) { const id = this.regrab.id; this.clearWire(); this.store.edit((d) => { d.wires = d.wires.filter((w) => w.id !== id); }); } else this.cancel();
  }
  private connect(to: string): void {
    const a = this.from!, old = this.regrab, t = this.terminals.find((q) => q.id === to); this.clearWire();
    if (a === to || !t || (t.busy && t.busy !== old?.id)) { this.sync(); this.reveal(old); return; }
    if (old && (old.a === to || old.b === to)) { this.reveal(old); return; }
    this.store.edit((d) => {
      if (old) d.wires = d.wires.filter((w) => w.id !== old.id);
      const id = this.store.freshId('w'); d.wires.push({ id, a, b: to, color: old?.color ?? this.autoColor(a, to) });
    });
  }
  private reveal(w: Wire | null): void { const e = w && this.wires.get(w.id); if (e) e.g.visible = true; }
  private clearWire(): void { this.from = null; this.armed = false; this.regrab = null; }
  cancel(): void { this.reveal(this.regrab); this.clearWire(); this.highlight = null; }
  private autoColor(a: string, b: string): string {
    const s = `${a} ${b}`;
    if (/:GND|:[tb]-|:-$/.test(s)) return WIRE_COLORS[1];
    if (/:5V|:3V3|:VCC|:[tb]\+/.test(s)) return WIRE_COLORS[0];
    this.color = this.color >= WIRE_COLORS.length - 1 ? 2 : this.color + 1; return WIRE_COLORS[this.color];
  }

  // ------------------------------------------------------------ actions
  select(s: Selection): void {
    if (s && !(s.kind === 'part' ? this.visuals.has(s.id) : this.wires.has(s.id))) s = null;
    const changed = s?.id !== this.selection?.id; this.selection = s;
    this.box.visible = s?.kind === 'part';
    if (s?.kind === 'part') { this.box.box.setFromObject(this.visuals.get(s.id)!.v.root.children.length ? this.solid(s.id) : this.visuals.get(s.id)!.v.root); this.box.box.expandByScalar(0.12); }
    if (changed) this.onSelect?.();
  }
  /** Bounding object without halos and sound rings. */
  private solid(id: string): THREE.Object3D {
    const g = new THREE.Group(), root = this.visuals.get(id)!.v.root; root.updateWorldMatrix(true, true); const b = new THREE.Box3();
    root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).depthWrite !== false) b.expandByObject(m); });
    const q = new THREE.Mesh(new THREE.BoxGeometry(...b.getSize(new THREE.Vector3()).toArray())); q.position.copy(b.getCenter(new THREE.Vector3())); g.add(q); return g;
  }
  remove(): void {
    const s = this.selection; if (!s) return;
    if (s.kind === 'wire') this.store.edit((d) => { d.wires = d.wires.filter((w) => w.id !== s.id); });
    else {
      const p = this.store.part(s.id); if (!p || p.type === 'esp32') return;
      this.store.edit((d) => {
        d.parts = d.parts.filter((q) => q.id !== s.id); d.wires = d.wires.filter((w) => ![w.a, w.b].some((t) => t.startsWith(`${s.id}:`)));
        d.parts.forEach((q) => { if (q.plugs && Object.values(q.plugs).some((h) => h?.startsWith(`${s.id}:`))) q.plugs = undefined; });
      });
    }
    this.select(null);
  }
  rotate(): void { const s = this.selection; if (s?.kind !== 'part') return; this.store.edit((d) => { const p = d.parts.find((q) => q.id === s.id)!; p.rot = (p.rot + 1) % 4; if (p.plugs) p.plugs = undefined; }); }
  recolor(color: string): void { const s = this.selection; if (s?.kind === 'wire') this.store.edit((d) => { d.wires.find((w) => w.id === s.id)!.color = color; }); }
  add(p: Omit<Part, 'id' | 'x' | 'z' | 'rot'>): void {
    const id = this.store.freshId(`${p.type}_`);
    this.store.edit((d) => {
      let x = -1, z = 6.6; const busy = (a: number, b: number) => d.parts.some((q) => !q.plugs && q.type !== 'breadboard' && Math.hypot(q.x - a, q.z - b) < 1.8); while (busy(x, z) && x < 14) x += 2;
      d.parts.push({ id, x, z, rot: 0, ...p });
    });
    this.select({ kind: 'part', id });
  }
  /** Point at the two ends of a connection that should be made. */
  point(pair: [string, string] | null): void { this.highlight = pair; }

  // ------------------------------------------------------------ live state
  io(io: Io): void {
    for (const p of this.store.data.parts) {
      const v = this.visuals.get(p.id)?.v; if (!v?.set) continue;
      if (p.type === 'led') v.set(io.led[p.id] ?? 0, io.burnt.includes(p.id) ? 1 : 0);
      else if (p.type === 'buzzer') v.set(io.buzzer[p.id]?.volume ?? 0, io.buzzer[p.id]?.hz ?? 0);
      else if (p.type === 'vibrator') v.set(io.vibrator[p.id] ?? 0);
    }
    for (const w of this.store.data.wires) {
      const e = this.wires.get(w.id); if (!e) continue;
      const g = [w.a, w.b].map((t) => /^esp:(\d+)$/.exec(t)?.[1]).find(Boolean), s = g ? io.pins[g] : undefined;
      e.m.emissiveIntensity = s && s[0] !== 1 && (s[1] || s[3] > 0) ? 0.75 : 0;
    }
  }
  power(on: boolean, sonar: string | null): void { for (const p of this.store.data.parts) { const v = this.visuals.get(p.id)?.v; if (p.type === 'esp32') v?.set?.(on ? 1 : 0); if (p.type === 'hcsr04') v?.set?.(on && sonar === p.id ? 1 : 0); } }
  /** A packet on the USB cable: 1 = PC to board (image), -1 = board to PC (telemetry). */
  pulse(dir: 1 | -1): void {
    const esp = this.store.data.parts.find((p) => p.type === 'esp32'); if (esp) this.visuals.get(esp.id)?.v.set?.(1, dir === 1 ? 2 : 1);
    if (this.pulses.length > 14) return;
    const mesh = new THREE.Mesh(this.pulseGeo, new THREE.MeshBasicMaterial({ color: dir === 1 ? 0xffc400 : 0xffffff, toneMapped: false })); this.scene.add(mesh);
    this.pulses.push({ mesh, t: dir === 1 ? 0 : 1, speed: 1.5, dir });
  }

  tick(dt: number): void {
    if (this.flight) { const k = 1 - Math.exp(-dt * 6); this.camera.position.lerp(this.flight.p, k); this.controls.target.lerp(this.flight.t, k); if (this.camera.position.distanceTo(this.flight.p) < 0.05) this.flight = null; }
    this.controls.update();
    for (const e of this.visuals.values()) e.v.tick?.(dt);
    for (const p of [...this.pulses]) { p.t += p.dir * p.speed * dt; if (p.t > 1 || p.t < 0) { this.scene.remove(p.mesh); (p.mesh.material as THREE.Material).dispose(); this.pulses.splice(this.pulses.indexOf(p), 1); } else if (this.usbPath) p.mesh.position.copy(this.usbPath.getPointAt(p.t)); }

    const at = (id: string | null) => (id ? this.terminals.find((t) => t.id === id) : undefined), breathe = 1 + Math.sin(performance.now() / 160) * 0.18;
    const a = at(this.highlight?.[0] ?? this.from ?? this.hover), b = at(this.highlight?.[1] ?? (this.from ? this.hover : null));
    this.ring.visible = !!a; if (a) { this.ring.position.copy(a.p); this.ring.scale.setScalar(this.highlight ? 1.7 * breathe : 1); }
    this.ringB.visible = !!b; if (b) { this.ringB.position.copy(b.p); this.ringB.scale.setScalar(this.highlight ? 1.7 * breathe : 1); }
    const h = at(this.hover), hole = h && this.store.part(h.id.split(':')[0])?.type === 'breadboard' ? h.id.split(':') : null; let n = 0;
    if (hole) { const s = strip(hole[1]), m = new THREE.Matrix4(); for (const t of this.terminals) if (t.id.startsWith(`${hole[0]}:`) && strip(t.id.split(':')[1]) === s && n < 60) this.net.setMatrixAt(n++, m.makeTranslation(t.p.x, t.p.y + 0.008, t.p.z)); this.net.instanceMatrix.needsUpdate = true; }
    this.net.count = n;

    if (this.ghost) { this.scene.remove(this.ghost); this.ghost.geometry.dispose(); this.ghost = null; }
    const start = at(this.from);
    if (start && this.pointer.inside) {
      let end = at(this.hover)?.p.clone();
      if (!end) { this.ray.setFromCamera(this.mouse, this.camera); end = this.ray.ray.intersectPlane(new THREE.Plane(UP, -1.6), new THREE.Vector3()) ?? undefined; }
      if (end && end.distanceTo(start.p) > 0.05) { this.ghost = new THREE.Mesh(new THREE.TubeGeometry(this.path(start.p, end, this.exit(start.id), UP, 0.3), 30, 0.075, 8), new THREE.MeshStandardMaterial({ color: this.regrab?.color ?? 0x0b0c12, roughness: 0.5 })); this.scene.add(this.ghost); }
    }
    for (const [id, e] of this.wires) if (this.selection?.id === id) e.m.emissiveIntensity = 0.9 * breathe;
    for (const e of this.wires.values()) if (this.bare === e.g.visible && !this.regrab) e.g.visible = !this.bare;
    this.placeBadges();
  }
  private placeBadges(): void {
    const list = this.issues.filter((i) => i.part && i.level !== 'info'), v = new THREE.Vector3();
    while (this.badges.children.length < list.length) this.badges.appendChild(document.createElement('span'));
    [...this.badges.children].forEach((el, i) => {
      const s = el as HTMLElement, it = list[i], root = it && this.visuals.get(it.part!)?.v.root; s.hidden = !root; if (!root) return;
      v.copy(root.position).setY(root.position.y + 2.6).project(this.camera); s.textContent = '!'; s.title = it.text; s.dataset.level = it.level;
      s.style.transform = `translate(${((v.x + 1) / 2) * this.pane.clientWidth}px, ${((1 - v.y) / 2) * this.pane.clientHeight}px) translate(-50%,-100%)`;
    });
  }
}
import { LEGS as visualLegs } from './circuit';
