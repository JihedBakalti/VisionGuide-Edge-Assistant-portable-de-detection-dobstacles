/**
 * Dataset renderer, driven by ml/render_dataset.py in a headless browser.
 *   ?split=train&seed=1&n=6000        domain-randomised scenes
 *   ?split=building&seed=9&n=2000     the demo building, never used for training
 * Each record: 64x64 luminance bytes + 8 bytes (label, alt, ambiguous, fault, distance_mm u16, scene u16).
 */
import * as THREE from 'three';
import { AUTRE, CLASSES, Pose, Truth, groundTruth, rng, sonar } from './world/geometry';
import { RandomScene } from './world/randomScene';
import { Building, LAYER_CEILING } from './world/building';
import { EdgeCamera, FAULTS, FRAME, Fault, Optics, isp } from './world/sensor';
import { pick, span } from './world/kit';
import { PITCH } from './world/walker';

const q = new URLSearchParams(location.search);
const split = q.get('split') ?? 'train', seed = Number(q.get('seed') ?? 1), total = Number(q.get('n') ?? 500);
const r = rng(seed * 7919 + 13), REC = FRAME * FRAME + 8, quota = Math.ceil(total / 5), have = [0, 0, 0, 0, 0];
const log = document.getElementById('log')!;
const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('c') as HTMLCanvasElement, antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const eye = new EdgeCamera(); eye.camera.layers.enable(LAYER_CEILING);
let buf: Uint8Array[] = [], sent = 0, sceneId = seed * 1000;

async function flush(): Promise<void> {
  if (!buf.length) return;
  const all = new Uint8Array(buf.length * REC); buf.forEach((b, i) => all.set(b, i * REC));
  sent += buf.length; buf = [];
  await fetch(`/chunk?split=${split}&seed=${seed}`, { method: 'POST', body: all });
}
function optics(): Optics {
  return { target: span(r, 0.32, 0.6), strength: span(r, 0.3, 1), gamma: span(r, 0.75, 1.35), contrast: span(r, 0.75, 1.3), blur: span(r, 0, 1.6), motion: r() < 0.25 ? span(r, 0, 3.5) : 0, noise: span(r, 0.004, 0.036), vignette: span(r, 0, 0.4) };
}
function record(scene: THREE.Scene, pose: Pose, truth: Truth, dist: number): void {
  const want = have[AUTRE] < quota && r() < 0.24;
  let fault: Fault = 'none', label = truth.label, alt = truth.alt, amb = truth.ambiguous;
  if (want) {
    fault = r() < 0.12 ? 'tilt' : pick(r, FAULTS); label = alt = AUTRE; amb = false;
    if (fault === 'tilt') pose = { ...pose, pitch: r() < 0.5 ? span(r, 0.75, 1.3) : span(r, -1.45, -1.1), roll: span(r, -0.6, 0.6) };
  }
  if (have[label] >= quota) return;
  const px = isp(eye.capture(renderer, scene, pose), optics(), fault, r);
  const b = new Uint8Array(REC), mm = Math.round(dist * 10); b.set(px);
  b.set([label, alt, amb ? 1 : 0, fault === 'none' ? 0 : 1 + ['cover', 'dark', 'glare', 'blur', 'dirt', 'tilt'].indexOf(fault), mm & 255, mm >> 8, sceneId & 255, (sceneId >> 8) & 255], FRAME * FRAME);
  buf.push(b); have[label]++;
}
const done = () => have.every((h) => h >= quota);

async function randomised(): Promise<void> {
  while (!done()) {
    const s = new RandomScene(r); sceneId++;
    for (let i = 0, kept = 0; i < 60 && kept < 14; i++) {
      const p = s.pose(); if (!s.free(p)) continue;
      const before = buf.length, t = s.truth(p);
      if (t.ambiguous && r() < 0.5) continue;
      record(s.scene, p, t, s.distance(p)); if (buf.length > before) kept++;
    }
    s.dispose();
    if (buf.length >= 400) { await flush(); log.textContent = `${split} seed ${seed}: ${sent}/${total}  ${have.join(' ')}`; }
  }
}
async function building(): Promise<void> {
  const b = new Building(); sceneId++;
  let guard = 0;
  while (!done() && guard++ < 400000) {
    b.update(0.25); if (r() < 0.02) b.stepAside(); if (r() < 0.02) b.reset();
    const hall = r() < 0.6, hx = span(r, -7.6, 5.6), hz = span(r, -27.6, -18.4);
    // in the hall the walker heads for a door, a staircase or a person, or simply looks around
    const aim = () => {
      if (r() < 0.35) return r() * 6.28;
      const [tx, tz] = pick(r, [[-8, -24], [-8, -24], [6, -24], [6, -24], [0, -28], [3.9, -18], [-5.2, -28], ...b.colliders.filter((c) => c.cls === 'person').map((c) => [c.x, c.z])]);
      return Math.atan2(-(tx - hx), -(tz - hz)) + span(r, -0.25, 0.25);
    };
    const p: Pose = { x: hall ? hx : span(r, -0.8, 0.8), z: hall ? hz : span(r, -18, 1.8), y: span(r, 1.2, 1.36), floorY: 0, yaw: hall ? aim() : pick(r, [0, 0, 0, Math.PI]) + span(r, -0.3, 0.3), pitch: PITCH + span(r, -0.08, 0.08), roll: span(r, -0.04, 0.04), fov: 62 };
    if (b.colliders.some((c) => { const dx = p.x - c.x, dz = p.z - c.z, lx = dx * c.cos - dz * c.sin, lz = dx * c.sin + dz * c.cos; return c.cls !== 'floor' && c.cls !== 'ceil' && Math.abs(lx) < c.hx + 0.25 && Math.abs(lz) < c.hz + 0.25; })) continue;
    record(b.scene, p, groundTruth(p, b.colliders), sonar(p, b.colliders, r));
    if (buf.length >= 400) { await flush(); log.textContent = `${split}: ${sent}/${total}  ${have.join(' ')}`; }
  }
}
const t0 = performance.now();
(split === 'building' ? building() : randomised()).then(flush).then(() => {
  const info = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
  const gpu = info ? renderer.getContext().getParameter(info.UNMASKED_RENDERER_WEBGL) : '?';
  log.textContent += `\nfini: ${sent} images en ${((performance.now() - t0) / 1000).toFixed(1)} s (${CLASSES.length} classes)`;
  return fetch(`/done?split=${split}&seed=${seed}&n=${sent}&gpu=${encodeURIComponent(String(gpu))}`, { method: 'POST' });
}).catch((e) => fetch(`/fail?split=${split}&seed=${seed}&m=${encodeURIComponent(String(e?.stack ?? e))}`, { method: 'POST' }));
