/**
 * Shoots the demonstration film, driven by tools/demo_video.py in a headless browser: the chest camera's
 * view of the guided walk, image by image, so that the result does not depend on the speed of the PC.
 * The pedestrian reacts to the right answer 0.6 s late, as someone would: the board itself plays no part here.
 */
import '@fontsource/ibm-plex-sans/600.css';
import * as THREE from 'three';
import { AUTRE, groundTruth, rng, sonar } from './world/geometry';
import { Building, LAYER_CEILING } from './world/building';
import { Mission } from './world/mission';
import { FOV, Walker } from './world/walker';
import type { Track } from './io/media';

const W = 1280, H = 720, FPS = 30, REACTION = 0.6, END = 1.2;
const log = document.getElementById('log')!, view = document.getElementById('c') as HTMLCanvasElement, ink = view.getContext('2d')!;
const post = (path: string, body: BodyInit) => fetch(path, { method: 'POST', body }).then((r) => { if (!r.ok) throw new Error(`${path} ${r.status}`); });

async function shoot(): Promise<void> {
  await document.fonts.load('600 20px "IBM Plex Sans"');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true }); renderer.setSize(W, H, false);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.NeutralToneMapping;
  const b = new Building(), w = new Walker(b), m = new Mission(w, b), cam = new THREE.PerspectiveCamera(FOV, W / H, 0.04, 60), rnd = rng(2026); cam.layers.enable(LAYER_CEILING);
  const track: Track = { fps: FPS, cm: [], truth: [], chapters: [] }, heard: [number, number][] = []; let now = '', cover = 0, tail = 0;
  m.start();
  for (let i = 0; tail < END * FPS; i++) {
    const t = i / FPS; while (heard.length > 1 && heard[1][0] <= t) heard.shift();
    if (m.running) m.update(1 / FPS, heard.length && heard[0][0] <= t ? heard[0][1] : null); else tail++;
    b.update(1 / FPS); const p = w.camera(); w.sync(1 / FPS, 0, 0);
    const step = m.steps.find((s) => s.state === 'now'), masked = m.fault === 'cover', truth = masked ? { label: AUTRE, alt: AUTRE, ambiguous: false } : groundTruth(p, b.colliders);
    if (step && step.id !== now) { now = step.id; track.chapters.push({ t: Math.round(t * 10) / 10, title: step.title }); } else if (masked && now !== 'cover') { now = 'cover'; track.chapters.push({ t: Math.round(t * 10) / 10, title: 'Objectif masqué' }); }
    heard.push([t + REACTION, truth.label]); track.truth.push([truth.label, truth.alt, truth.ambiguous ? 1 : 0]); track.cm.push(Math.round(sonar(p, b.colliders, rnd)));
    cam.position.set(p.x, p.y, p.z); cam.rotation.set(p.pitch, p.yaw, p.roll, 'YXZ'); renderer.render(b.scene, cam); ink.drawImage(renderer.domElement, 0, 0);
    cover = Math.max(0, Math.min(1, cover + (masked ? 1 : -1) / (0.35 * FPS)));      // a sleeve slides over the lens in a third of a second
    if (cover > 0) {
      const y = H * (1.25 * cover - 0.25), g = ink.createLinearGradient(0, y, 0, y + H * 0.25); g.addColorStop(0, 'rgba(15,14,17,.985)'); g.addColorStop(1, 'rgba(15,14,17,0)'); ink.fillStyle = g; ink.fillRect(0, 0, W, H);
      const leak = ink.createLinearGradient(W, 0, W * 0.45, H * 0.5); leak.addColorStop(0, `rgba(92,80,74,${0.55 * cover})`); leak.addColorStop(1, 'rgba(92,80,74,0)'); ink.fillStyle = leak; ink.fillRect(0, 0, W, H);
    }
    await post(`/frame?i=${i}`, await new Promise<Blob>((ok, no) => view.toBlob((x) => (x ? ok(x) : no(new Error('image vide'))), 'image/jpeg', 0.96)));
    if (i % 60 === 0) log.textContent = `${t.toFixed(0)} s, ${m.caption}`;
    if (t > 200) throw new Error('le parcours ne se termine pas');
  }
  const missed = m.steps.filter((s) => s.state !== 'ok').map((s) => s.title); if (missed.length) throw new Error(`parcours incomplet : ${missed.join(', ')}`);
  await post('/done', JSON.stringify(track));
}
shoot().catch((e) => fetch('/fail', { method: 'POST', body: String((e as Error)?.stack ?? e) }));
