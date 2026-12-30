/**
 * Tourne les plans 3D du film, image par image, avec les scènes du projet : aucun plan ne dépend de la vitesse du PC.
 * ?plan=nom[&essai=0,1.5,3]  ;  piloté par video/tourner.py. Le parcours est rejoué d'après plans/parcours.json (un vrai passage).
 */
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource-variable/atkinson-hyperlegible-next';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Store } from '../../web/src/bench/circuit';
import { Bench, Io } from '../../web/src/bench/view';
import { rng } from '../../web/src/world/geometry';
import { Building, LAYER_CEILING, LAYER_HELPER } from '../../web/src/world/building';
import { DEFAULT_OPTICS, EdgeCamera, isp } from '../../web/src/world/sensor';
import { Walker } from '../../web/src/world/walker';

const W = 1920, H = 1080, SS = 1.5, FPS = 60, INK = 0x0b0c12, YELLOW = 0xffc400, STONE = 0xeceae5;
const q = new URLSearchParams(location.search), out = document.getElementById('c') as HTMLCanvasElement, g2 = out.getContext('2d')!; g2.imageSmoothingQuality = 'high';
const post = (path: string, body: BodyInit) => fetch(path, { method: 'POST', body }).then((r) => { if (!r.ok) throw new Error(`${path} ${r.status}`); });
const cl = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x)), io3 = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), ioS = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2, oQ = (t: number) => 1 - (1 - t) ** 4;
type Key = [number, ...number[]];
/** Images clés de vecteurs, interpolées en douceur (Catmull-Rom sur le temps, sans à-coup aux points de passage). */
function path(keys: Key[], t: number): number[] {
  if (t <= keys[0][0]) return keys[0].slice(1); const n = keys.length; if (t >= keys[n - 1][0]) return keys[n - 1].slice(1);
  let i = 0; while (keys[i + 1][0] < t) i++; const a = keys[i], b = keys[i + 1], h = b[0] - a[0], u = (t - a[0]) / h;
  const slope = (k: number, d: number) => (k <= 0 || k >= n - 1 ? 0 : (keys[k + 1][d] - keys[k - 1][d]) / (keys[k + 1][0] - keys[k - 1][0]));
  return a.slice(1).map((_, j) => { const d = j + 1, m0 = slope(i, d) * h, m1 = slope(i + 1, d) * h, u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * a[d] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * b[d] + (u3 - u2) * m1; });
}
const cam = new THREE.PerspectiveCamera(36, W / H, 0.03, 200);
/** pos, cible, focale ; bande = vrai si le bandeau jaune du film couvre le bas de l'image. */
function shoot(k: number[], bande = true, droite = 0): void { cam.fov = k[6]; cam.position.set(k[0], k[1], k[2]); if (bande || droite) cam.setViewOffset(W, H, droite, bande ? 72 : 0, W, H); else cam.clearViewOffset(); cam.updateProjectionMatrix(); cam.lookAt(k[3], k[4], k[5]); }
const screen = (p: THREE.Vector3): [number, number] => { const v = p.clone().project(cam); return [Math.round((v.x + 1) * W * 5) / 10, Math.round((1 - v.y) * H * 5) / 10]; };

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true }); renderer.setSize(W * SS, H * SS, false);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.NeutralToneMapping;
const draw = (s: THREE.Scene) => { renderer.render(s, cam); g2.drawImage(renderer.domElement, 0, 0, W, H); };

// ------------------------------------------------------------ le vrai passage, rejoué
type Pas = [number, number, number, number, number, number, number, number, string | 0, number];
interface Log { pas: Pas[]; reponses: [number, number, number, number, number, number, number, number][]; signaux: [number, Io][] }
const log: Log = await (await fetch('/plans/parcours.json')).json(), choix: { alertes: Record<string, number>; arret: number } = await (await fetch('/plans/choix.json')).json(), A = choix.alertes;
class Replay {
  readonly b = new Building(); readonly w = new Walker(this.b); private i = 0; private t = 0; cover = 0;
  constructor() { this.b.restart(); }
  to(t: number): void {
    const w = this.w as unknown as { x: number; z: number; yaw: number; walked: number; speed: number };
    while (this.i < log.pas.length && this.t < t) { const p = log.pas[this.i++]; this.t += p[0]; if (this.t > A.personne + 1.1) this.b.stepAside(); this.b.update(p[0]); Object.assign(w, { x: p[1], z: p[2], yaw: p[3], walked: p[4], speed: p[5] }); this.w.sync(p[0], p[6], p[7]); this.cover = p[9]; }
  }
}
const helper = (w: Walker) => w as unknown as { frustum: THREE.LineSegments; cone: THREE.Mesh; led: THREE.Mesh; cane: THREE.Group; walked: number; speed: number };

// ------------------------------------------------------------ le décor noir : une bande, un marcheur, et un écho
const sonarMat = (strength: number, sol = false) => new THREE.ShaderMaterial({
  ...(sol ? { transparent: true, blending: THREE.AdditiveBlending } : {}), defines: sol ? { SOL: 1 } : {}, side: THREE.DoubleSide, uniforms: { o: { value: new THREE.Vector3() }, r: { value: [-1, -1] }, k: { value: strength }, base: { value: 0 }, fade: { value: 1 } },
  vertexShader: 'varying vec3 w; varying vec3 n; void main(){ vec4 p = vec4(position,1.); vec3 m = normal;\n#ifdef USE_INSTANCING\n p = instanceMatrix * p; m = mat3(instanceMatrix) * m;\n#endif\n w = (modelMatrix * p).xyz; n = mat3(modelMatrix) * m; gl_Position = projectionMatrix * viewMatrix * vec4(w,1.); }',
  fragmentShader: `varying vec3 w; varying vec3 n; uniform vec3 o; uniform float r[2]; uniform float k; uniform float base; uniform float fade;
    void main(){ float d = distance(w, o), s = .22 + .78 * abs(dot(normalize(n), normalize(cameraPosition - w))), a = base, f = 0.;
      for (int i = 0; i < 2; i++) { float e = r[i] - d; if (e > 0.) { a = max(a, exp(-e / 7.)); f = max(f, exp(-e * 9.)); } }
      float ring = smoothstep(.045, .0, abs(fract(d * 1.25) - .5) - .012); vec3 c = mix(vec3(.925,.918,.898) * (s * a * k * .5 + ring * a * .2), vec3(1., .768, 0.), min(1., f * 1.25)), ink = vec3(.0431,.0471,.0706);
      #ifdef SOL
      gl_FragColor = vec4(c * fade, 1.);
      #else
      gl_FragColor = vec4(mix(ink, min(c + ink, vec3(1.)), fade), 1.);
      #endif
    }` });
class Dark {
  readonly scene: THREE.Scene; readonly b = new Building(); readonly w = new Walker(this.b); private mats: THREE.ShaderMaterial[] = []; readonly key = new THREE.SpotLight(0xffffff, 60, 14, 0.36, 1, 1.1); readonly room: THREE.Object3D;
  private yellow = new THREE.MeshStandardMaterial({ color: 0xffbe00, roughness: 0.75 }); private floor: THREE.Mesh;
  constructor(largeur = 14) {
    this.scene = this.b.scene; this.scene.background = new THREE.Color(INK); this.room = this.b.kit.root;
    this.scene.traverse((o) => { if ((o as THREE.Light).isLight) o.visible = false; });
    const plain = sonarMat(1.6), hot = sonarMat(3.1), sol = sonarMat(1.6, true); this.mats = [plain, hot, sol]; const near = new THREE.Vector3(), box = new THREE.Box3(); this.scene.fog = new THREE.Fog(INK, 5, 10.5);
    this.b.blocker.root.traverse((o) => { o.userData.hot = true; });
    this.room.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; m.getWorldPosition(near); m.material = o.userData.hot || (Math.abs(near.z + 12.9) < 0.6 && Math.abs(near.x + 0.35) < 0.6 && near.y < 1) ? hot : box.setFromObject(m).max.y < 0.02 && box.min.y > -0.4 ? sol : plain; m.castShadow = m.receiveShadow = false; });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(largeur, 26).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1b1d28, roughness: 0.95 })); this.floor.position.set(0, -0.004, -6); this.floor.receiveShadow = true; this.scene.add(this.floor);
    this.key.castShadow = true; this.key.shadow.mapSize.set(2048, 2048); this.key.shadow.bias = -0.0004; this.key.shadow.normalBias = 0.01; this.key.shadow.radius = 5; this.scene.add(this.key, this.key.target, new THREE.HemisphereLight(0xffffff, 0x20222c, 0.42));
    const h = helper(this.w); h.frustum.visible = h.cone.visible = h.led.visible = false;
    this.w.body.root.traverse((o) => { o.castShadow = true; const m = o as THREE.Mesh, g = m.geometry as THREE.BoxGeometry | undefined; if (g?.type === 'BoxGeometry' && m.position.y < 0) { const { width, height, depth } = g.parameters; m.geometry = new RoundedBoxGeometry(width * 1.06, height, depth, 6, Math.min(width, height, depth) * 0.48); } });
  }
  /** Une dalle : nervures qu'on suit, ou plots qui préviennent. */
  tile(x: number, z: number, yaw: number, domes = false): THREE.Object3D {
    const g = new THREE.Group(), S = 0.3, slab = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.012, S - 0.006), this.yellow); slab.position.y = 0.006; slab.receiveShadow = true; g.add(slab);
    if (domes) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.027, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.62, 1), this.yellow); m.position.set(-0.25 + i * 0.1, 0.012, -0.1 + j * 0.1); m.castShadow = m.receiveShadow = true; g.add(m); }
    else for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.0205, S - 0.075, 5, 14).rotateX(Math.PI / 2).scale(1, 0.75, 1), this.yellow); m.position.set(-0.24 + i * 0.12, 0.011, 0); m.castShadow = m.receiveShadow = true; g.add(m); }
    g.position.set(x, 0, z); g.rotation.y = yaw; this.scene.add(g); return g;
  }
  line(z0: number, z1: number): void { for (let z = z0; z > z1 + 0.01; z -= 0.3) this.tile(0, z, 0); }
  wave(o: THREE.Vector3, r: [number, number], base = 0, fade = 1): void { for (const m of this.mats) { m.uniforms.o.value.copy(o); m.uniforms.r.value = r; m.uniforms.base.value = base; m.uniforms.fade.value = fade; } }
  walk(z: number, walked: number, speed: number, dt: number, x = 0, yaw = 0): void { Object.assign(this.w, { x, z, yaw, walked, speed }); this.w.sync(dt, 400, 0); helper(this.w).cane.rotation.z = Math.sin(walked * 4.2) * 0.2; this.key.position.set(x + 1.5, 4.6, z + 0.6); this.key.target.position.set(x, 0, z - 0.75); }
  get tip(): THREE.Vector3 { this.w.body.root.updateMatrixWorld(true); return new THREE.Vector3(0, -1.19, 0).applyMatrix4(helper(this.w).cane.matrixWorld); }
}

interface Plan { dur: number; frame: (t: number, dt: number) => void; meta?: Record<string, unknown> }
const both = (s: THREE.Scene, w: Walker) => { cam.layers.enable(LAYER_HELPER); void s; void w; };

/** 13 s d'un seul tenant : la canne sur la bande, l'arrêt sur les plots, le noir, puis l'écho. */
function bande(): Plan {
  const d = new Dark(), END = -3.35, STOP = 7.5, V = (Math.PI / 1.25) / 4.2, meta: Record<string, unknown> = {}; both(d.scene, d.w); d.line(2.7, -4.05); for (const z of [-4.2, -4.5]) d.tile(0, z, 0, true);
  const ticks: number[] = []; let side = 0;
  const walked = (t: number) => (t < STOP - 1 ? V * t : V * (STOP - 1) + V * oQ(cl((t - STOP + 1) / 1.6)) * 0.42);     // il ralentit sur les plots
  const total = walked(99);
  return { dur: 13.4, meta, frame: (t, dt) => {
    const s = walked(t), z = END + (total - s); d.walk(z, s, (walked(t + 0.01) - walked(t - 0.01)) / 0.02, dt, -0.2); const tip = d.tip, sg = Math.sign(Math.cos(s * 4.2)); if (sg !== side && t < STOP) { side = sg; ticks.push(Math.round(t * 1000) / 1000); } meta.ticks = ticks;
    const o = new THREE.Vector3(-0.2, 1.27, z - 0.2), r = (a: number) => (t < a ? -1 : (t - a) * 8.5); d.room.visible = t >= 9.9; d.wave(o, [r(10), r(11.25)], 0, 1 - io3(cl((t - 12.35) / 0.85)));
    const f = 1 - io3(cl((t - 12.35) / 0.85)); d.key.intensity = 26 * f; d.scene.traverse((l) => { if ((l as THREE.HemisphereLight).isHemisphereLight && l.visible) (l as THREE.HemisphereLight).intensity = 0.42 * f; });
    const k = path([[0, 0.72, 0.17, -1.75, -0.02, 0.07, -0.72, 34], [2.6, 0.78, 0.26, -1.72, 0.0, 0.1, -0.62, 34], [4.6, 2.3, 1.05, -0.9, 0.05, 0.62, -0.45, 38], [6.6, 1.9, 1.8, 1.9, 0.15, 0.8, -1.0, 41], [8.6, 0.85, 2.05, 3.0, 0.32, 1.0, -2.6, 42], [10, 0.72, 2.06, 3.0, 0.36, 1.02, -3.0, 42], [13.4, 0.52, 1.9, 2.3, 0.3, 1.08, -3.6, 42]], t);
    shoot([k[0], k[1], z + k[2], k[3], k[4], z + k[5], k[6]], false); draw(d.scene); meta.poitrine = screen(o);
  } };
}
/** La fin : la bande repart, contourne la personne, et le marcheur la suit. */
function retour(): Plan {
  const d = new Dark(2.58); d.scene.fog = null; both(d.scene, d.w); d.line(-0.6, -4.05); for (const z of [-4.2, -4.5]) d.tile(0, z, 0, true);
  const route = new THREE.CatmullRomCurve3([[0, -4.65], [0.02, -5.2], [0.42, -6.1], [0.78, -7.1], [0.8, -8.1], [0.45, -9.2], [0.05, -10.2], [0, -11.2], [0.3, -12.2], [0.55, -13.1], [0.3, -14.2], [0, -15.4]].map(([x, z]) => new THREE.Vector3(x, 0, z))), L = route.getLength(), n = Math.floor(L / 0.3);
  const tiles = Array.from({ length: n }, (_, i) => { const p = route.getPointAt((i + 0.5) / n), a = route.getTangentAt((i + 0.5) / n); return d.tile(p.x, p.z, Math.atan2(-a.x, -a.z)); }); let walked = 0;
  return { dur: 7.2, frame: (t, dt) => {
    d.wave(new THREE.Vector3(0, 1.27, -3.5), [Math.max(-1, (t - 0.1) * 9), -1], 0.62 * cl((t - 0.8) / 1.5), 1); d.room.visible = true; const on = cl((t - 0.35) / 3.6) * (n + 3);
    tiles.forEach((o, i) => { const u = cl((on - i) / 3); o.visible = u > 0; const e = 1 - (1 - u) ** 3; o.position.y = (1 - e) * 0.16; o.scale.setScalar(0.72 + 0.28 * e); });
    const go = cl((t - 1.1) / 6.1), s = go * go * (1.6 - 0.6 * go) * 4.0, u = s / L; walked += Math.max(0, s - (walked || 0)); const start = -3.35, before = 1.3, p = s < before ? new THREE.Vector3(0, 0, start - s) : route.getPointAt(cl((s - before) / L)), a = s < before ? new THREE.Vector3(0, 0, -1) : route.getTangentAt(cl((s - before) / L)); void u;
    d.walk(p.z, s, 0.9 * cl(go * 4), dt, p.x, Math.atan2(-a.x, -a.z)); d.key.position.set(p.x + 1.2, 6.5, p.z - 0.5); d.key.target.position.set(p.x * 0.5, 0, p.z - 2.6); d.key.angle = 0.8; d.key.intensity = 62;
    const k = path([[0, 0.3, 2.3, -0.7, 0, 0.9, -6.6, 42], [2.6, 0.7, 5.6, -1.6, 0.1, 0.2, -6.4, 42], [7.2, 0.25, 9.6, -5.6, 0.12, 0, -8.0, 44]], t); shoot(k, false, 330 * io3(cl((t - 0.8) / 2.2))); draw(d.scene);
  } };
}

/** Les images de la miniature : l'écho sous plusieurs cadrages, puis le marcheur détouré (fond transparent). */
function mini(): Plan {
  const d = new Dark(); both(d.scene, d.w); d.line(2.7, -4.05); for (const z of [-4.2, -4.5]) d.tile(0, z, 0, true); const z = -3.35, o = new THREE.Vector3(-0.2, 1.27, z - 0.2);
  const echo: [number[], number, number, number][] = [      // caméra (relative au marcheur), front de l'écho, écho précédent, décalage
    [[0.72, 1.95, 3.0, 0.36, 1.08, -3.0, 42], 2.15, 5.15, 330], [[0.6, 1.5, 2.7, 0.3, 1.2, -3.0, 44], 2.0, 5.1, 380]];
  const pose: [number, number[]][] = [[0.32, [4.6, 0.95, -0.35, 0, 0.9, -0.35, 26]]];
  return { dur: (echo.length + pose.length) / FPS, frame: (t, dt) => {
    const i = Math.round(t * FPS), e = echo[i], c = pose[i - echo.length]; g2.clearRect(0, 0, W, H);
    if (e) { d.walk(z, 7.1, 0, dt, -0.2); d.room.visible = true; d.wave(o, [e[2], e[1]], 0.05, 1); d.key.intensity = 34; const k = e[0]; shoot([k[0], k[1], z + k[2], k[3], k[4], z + k[5], k[6]], false, e[3]); return draw(d.scene); }
    d.room.visible = false; d.scene.fog = null; d.scene.background = null; renderer.setClearColor(0, 0); d.scene.children.forEach((x) => { if (x !== d.w.body.root && !(x as THREE.Light).isLight && x !== d.key.target && !x.getObjectById(d.w.body.root.id)) x.visible = false; });
    for (let j = 0; j < 40; j++) d.walk(z, c[0], 0.9, 1 / 30, 0); d.key.position.set(3.2, 5, z - 2.2); d.key.target.position.set(0, 0.8, z); d.key.angle = 0.7; d.key.intensity = 70; d.scene.traverse((l) => { if ((l as THREE.HemisphereLight).isHemisphereLight && l.visible) (l as THREE.HemisphereLight).intensity = 1.5; });
    const k = c[1]; shoot([k[0], k[1], z + k[2], k[3], k[4], z + k[5], k[6]], false); draw(d.scene);
  } };
}

// ------------------------------------------------------------ le monde, éclairé
const LENS = new THREE.Vector3(0, 1.29, -0.18), EARS = new THREE.Vector3(0, 1.255, -0.18);
/** De la caméra de poitrine jusqu'au champ de vision posé sur l'escalier. */
function capteurs(): Plan {
  const p = new Replay(); cam.layers.enable(LAYER_HELPER); const T0 = choix.arret - 5.6, h = helper(p.w), pts: [number, number][][] = [], c = new THREE.Color(YELLOW).getHex();
  return { dur: 5.4, meta: { points: pts }, frame: (t) => {
    p.to(T0 + t); h.led.visible = false; for (const m of [h.frustum.material, h.cone.material] as THREE.MeshBasicMaterial[]) m.color.setHex(c); const show = cl((t - 2.6) / 0.7); (h.frustum.material as THREE.LineBasicMaterial).opacity = 0.95 * show; (h.cone.material as THREE.MeshBasicMaterial).opacity = 0.3 * show;
    const k = path([[0, -0.72, 1.36, 0.3, 0, 1.27, 0, 30], [2.1, -0.62, 1.34, 0.2, 0, 1.27, 0, 30], [3.7, 0.7, 2.1, 1.9, -0.9, 1.0, 0, 40], [5.4, 2.6, 2.35, 0.95, -2.4, 0.85, 0, 44]], t);      // repère du marcheur : -x devant lui, z à sa droite
    shoot([p.w.x + k[0], k[1], p.w.z + k[2], p.w.x + k[3], k[4], p.w.z + k[5], k[6]]); draw(p.b.scene); p.w.body.root.updateMatrixWorld(true); pts.push([LENS, EARS].map((v) => screen(p.w.body.root.localToWorld(v.clone()))) as [number, number][]);
  } };
}
/** Ce que voit la caméra de poitrine. La dernière image est aussi prise par le vrai capteur simulé, en 64×64. */
function oeil(): Plan {
  const p = new Replay(), T0 = choix.arret - 2.45, meta: Record<string, unknown> = {}, eye = new EdgeCamera(); cam.layers.disable(LAYER_HELPER); cam.layers.enable(LAYER_CEILING); eye.camera.layers.enable(LAYER_CEILING); p.w.helpers(false);
  return { dur: 2.5, meta, frame: (t) => { p.to(T0 + t); const c = p.w.camera(); cam.fov = c.fov; cam.clearViewOffset(); cam.updateProjectionMatrix(); cam.position.set(c.x, c.y, c.z); cam.rotation.set(c.pitch, c.yaw, c.roll, 'YXZ'); if (t > 2.45) { const px = isp(eye.capture(renderer, p.b.scene, c), DEFAULT_OPTICS, 'none', rng(7)); meta.px64 = Array.from(px); renderer.setSize(W * SS, H * SS, false); } draw(p.b.scene); } };
}
/** Un danger du parcours, tel qu'il s'est passé : positions, réponse et couleur viennent de l'enregistrement. */
/** L'alerte tombe toujours 1,25 s après la coupe : le troisième temps de la mesure. */
function danger(alerte: number, keys: Key[], cone = true, dur = 3): Plan {
  const t0 = alerte - 1.25;
  const p = new Replay(); cam.layers.enable(LAYER_HELPER); cam.layers.enable(LAYER_CEILING); const h = helper(p.w), m = h.cone.material as THREE.MeshBasicMaterial; let op = 0;      // le cône n'apparaît qu'avec une alerte
  return { dur, meta: { t0 }, frame: (t, dt) => { p.to(t0 + t); h.led.visible = h.frustum.visible = false; const c = m.color.getHex(), on = c !== 0x0e7a43 && c !== 0x4c505c && c !== 0x7b898f; op += ((on ? 0.38 : 0) - op) * (1 - Math.exp(-dt * 14)); m.opacity = op; h.cone.visible = cone && op > 0.01; shoot(path(keys, t)); draw(p.b.scene); } };
}

// ------------------------------------------------------------ l'établi
class Banc {
  readonly bench: Bench; private i = 0;
  constructor() {
    this.bench = new Bench(new Store(), document.getElementById('banc')!); const pm = new THREE.PMREMGenerator(renderer); this.bench.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; this.bench.scene.environmentIntensity = 0.55; this.bench.power(true, 'sonar'); this.bench.sync();
  }
  /** Allume et fait vibrer ce que la vraie carte commandait à l'instant t du passage. */
  at(t: number): Io | null { while (this.i < log.signaux.length && log.signaux[this.i][0] <= t) this.i++; const s = this.i ? log.signaux[this.i - 1][1] : null; if (s) this.bench.io(s); return s; }
  go(t: number): void { this.i = 0; this.at(t); }
  get usb(): THREE.CatmullRomCurve3 { return (this.bench as unknown as { usbPath: THREE.CatmullRomCurve3 }).usbPath; }
}
function cable(): Plan {
  const s = new Banc(); let next = 0; cam.layers.set(0); const P = (u: number) => s.usb.getPointAt(cl(u));
  s.at(20.6);
  return { dur: 5.7, frame: (t, dt) => { if (t >= next) { s.bench.pulse(1); next += 1 / 7.5; } s.bench.tick(dt); const u = ioS(cl((t - 0.1) / 5.4)), a = P(u * 0.9), b = P(0.12 + u * 0.88), h = 8.6 - 2.2 * u; shoot([a.x + 4.4 - u * 3.2, a.y + h, a.z + 13.5 - u * 3.5, b.x + 0.5, b.y + 0.2, b.z, 33]); draw(s.bench.scene); } };
}
function carte(): Plan {
  const s = new Banc(); cam.layers.set(0); const pts: [number, number][][] = [], ids = s.bench.store.data.parts;
  const find = (type: string) => { const p = ids.find((x) => x.type === type)!; const t = type === 'led' ? 'bb:d5' : type === 'buzzer' ? 'bb:g6' : '', v = t ? s.bench.terminals.find((x) => x.id === t)!.p : p; return new THREE.Vector3(v.x + (type === 'led' ? 0.12 : 0), type === 'hcsr04' ? 2.6 : type === 'led' ? 2.35 : type === 'buzzer' ? 1.5 : 1.1, v.z); }, marks = ['esp32', 'hcsr04', 'led', 'buzzer', 'vibrator'].map(find); let next = 0;
  return { dur: 6.3, meta: { points: pts }, frame: (t, dt) => { s.at(20.6 + t); if (t >= next) { s.bench.pulse(1); next += 1 / 7.5; } s.bench.tick(dt);
    shoot(path([[0, -9.6, 4.6, 7.2, -7.4, 0.8, 0.2, 30], [1.9, -7.6, 7.2, 8.6, -6.2, 0.7, -0.2, 31], [3.9, 1.2, 15.5, 20.5, 0.4, 0.4, -0.3, 33], [6.3, 2.4, 16.1, 20.5, 0.8, 0.4, -0.3, 33]], t)); draw(s.bench.scene); pts.push(marks.map(screen)); } };
}
/** Quatre dangers, quatre signaux : les LED, le buzzer et le moteur suivent l'enregistrement de la carte. */
const CUTS = [A.personne, A.porte, A.monter, A.couvert].map((t) => t - 0.04), EACH = 2.5;
function alertes(): Plan {
  const s = new Banc(); cam.layers.set(0); let was = -1; const trou = (id: string) => s.bench.terminals.find((x) => x.id === `bb:${id}`)!.p, og = trou('d11'), ro = trou('d17'), bz = trou('g6');
  // une vue par signal : le buzzer et la LED orange, le moteur, la LED rouge, le buzzer seul
  const vues = [[(og.x + bz.x) / 2, 1.7, (og.z + bz.z) / 2, -2.4, 2.6, 7.4, 29], [8.4, 0.7, 0.2, 2.8, 4.4, -5.4, 30], [ro.x, 1.9, ro.z, 1.9, 2.2, 6.0, 29], [bz.x, 1.5, bz.z, -2.2, 3.0, 6.0, 29]];
  return { dur: EACH * 4, meta: { coupes: CUTS }, frame: (t, dt) => { const i = Math.min(3, Math.floor(t / EACH + 1e-6)), u = t - i * EACH; if (i !== was) { was = i; s.go(CUTS[i] + u); } else s.at(CUTS[i] + u); s.bench.tick(dt);
    const [x, y, z, dx, dy, dz, fov] = vues[i], f = 1.12 - 0.12 * ioS(u / EACH); shoot([x + dx * f + 0.5 * (u / EACH), y + dy * f, z + dz * f, x, y, z, fov]); draw(s.bench.scene); } };
}

const PLANS: Record<string, () => Plan> = {
  mini, bande, retour, capteurs, oeil, cable, carte, alertes,
  d1: () => danger(A.personne, [[0, 0.95, 1.05, -8.9, -0.05, 1.1, -5.2, 40], [3, 1.0, 1.25, -9.3, -0.02, 1.1, -5.4, 40]]),
  d2: () => danger(A.cartons, [[0, 0.75, 0.42, -14.2, -0.12, 0.6, -12.0, 42], [3, 0.95, 0.55, -14.0, -0.1, 0.65, -12.0, 42]]),
  d3: () => danger(A.porte, [[0, 1.9, 1.9, -22.0, 0.1, 1.15, -27.0, 40], [3, 1.5, 1.8, -22.9, 0.1, 1.15, -27.2, 40]]),
  d4: () => danger(A.monter, [[0, -2.6, 2.1, -21.6, -7.0, 1.0, -24.1, 42], [3, -3.0, 2.0, -21.7, -7.4, 1.05, -24.1, 42]]),
  d5: () => danger(A.descendre, [[0, 9.0, -0.55, -24.7, 5.2, 0.75, -24.0, 44], [3, 8.4, -0.35, -24.6, 4.9, 0.85, -24.0, 44]]),
  d6: () => danger(A.couvert, [[0, 5.45, 1.55, -23.15, 4.0, 1.2, -24.0, 38], [3, 5.2, 1.5, -23.3, 4.0, 1.22, -24.0, 36]], false),      // le cône rouge de l'alerte précédente gênerait
};

async function main(): Promise<void> {
  await Promise.all(['600 20px "IBM Plex Sans"', '600 20px "Atkinson Hyperlegible Next Variable"'].map((f) => document.fonts.load(f)));
  const name = q.get('plan')!, p = PLANS[name](), n = Math.round(p.dur * FPS), want = q.get('essai')?.split(',').map((x) => Math.round(Number(x) * FPS)); let k = 0;
  for (let i = 0; i < n; i++) {
    if (want && !want.includes(i) && !(name === 'oeil' && i === n - 1)) { const r = renderer.render; renderer.render = () => {}; p.frame(i / FPS, 1 / FPS); renderer.render = r; continue; }      // on avance sans dessiner
    p.frame(i / FPS, 1 / FPS); k++;
    await post(`/image?plan=${name}&i=${want ? k : i + 1}`, await new Promise<Blob>((ok, no) => out.toBlob((x) => (x ? ok(x) : no(new Error('image vide'))), name === 'mini' ? 'image/png' : 'image/jpeg', 0.93)));
  }
  await post(`/fini?plan=${name}`, JSON.stringify({ n, fps: FPS, ...p.meta }));
}
main().catch((e) => fetch(`/echec?plan=${q.get('plan')}`, { method: 'POST', body: String((e as Error)?.stack ?? e) }));
