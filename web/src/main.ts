import '@fontsource-variable/atkinson-hyperlegible-next'; import '@fontsource-variable/atkinson-hyperlegible-mono';
import '@fontsource/ibm-plex-sans/600.css';   // lettering of the signs inside the test building, seen by the camera: do not change
import './style.css';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Store, WIRE_COLORS, reference, unplugged } from './bench/circuit';
import { Bench, Io, Issue } from './bench/view';
import { Speaker } from './io/audio';
import { Link, Telemetry, bytes } from './io/link';
import { Media, MediaError } from './io/media';
import { CodePanel } from './ui/code';
import { BenchShot, Path, Rect, STOPS, Stop, place } from './nav';
import interCon from './brand/intercon-compact.svg?raw';
import visionGuide from './brand/visionguide.svg?raw';
import visionGuideFull from './brand/visionguide-full.svg?raw';
import { $, CLASS_CSS, CLASS_HEX, CLASS_TEXT, SHORT, gray, h, icon, nb, sign } from './ui/dom';
import { LinkPanel } from './ui/linkpanel';
import { MetricsPanel } from './ui/metricspanel';
import { ModelPanel } from './ui/modelpanel';
import { groundTruth, AUTRE, CLASSES, ESCALIER, MUR, PERSONNE } from './world/geometry';
import { Felt, Mission } from './world/mission';
import { Fault } from './world/sensor';
import { CamMode, WorldView } from './world/view';
import { START_Z } from './world/walker';

type Source = 'monde' | 'video' | 'webcam';
const FPS = 15;

$('#logo').innerHTML = visionGuide; $('#by').innerHTML = interCon; $('#opening').innerHTML = visionGuideFull;
const SANS = '"Atkinson Hyperlegible Next Variable", sans-serif', MONO = '"Atkinson Hyperlegible Mono Variable", monospace';
await Promise.all(['600 20px "IBM Plex Sans"', `600 20px ${SANS}`, `500 20px ${MONO}`].map((f) => document.fonts.load(f).catch(() => null)));

// ------------------------------------------------------------------ one renderer, two panes
const canvas = $<HTMLCanvasElement>('#gl'), stage = $('#stage'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1;
const store = new Store(), benchPane = $('#bench'), worldPane = $('#world'), bench = new Bench(store, benchPane), world = new WorldView(renderer, worldPane), mission = new Mission(world.walker, world.building);
const pm = new THREE.PMREMGenerator(renderer); bench.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; bench.scene.environmentIntensity = 0.55;
const link = new Link(), speaker = new Speaker(), mediaBox = $('#media'), media = new Media(mediaBox);      // the video lies under the canvas and shows through it

const keys = new Set<string>();
let stop: Stop = 'monde', pipOn = true, source: Source = 'monde', boardOn = false, seq = 0, latest: Telemetry | null = null, io: Io | null = null, sonarPart: string | null = null, links: { gpio: number; part: string; text: string; detail: string }[] = [], manualCm = 0;

function seg<T extends string>(host: HTMLElement, items: [T, string][], get: () => T, set: (v: T) => void): () => void {
  const bs = items.map(([v, label]) => h('button', { onclick: () => { set(v); draw(); } }, label)); host.replaceChildren(...bs);
  const draw = () => bs.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i][0] === get()))); draw(); return draw;
}
// ------------------------------------------------------------------ side panels
const code = new CodePanel((files) => { code.building(); void fetch('/api/build', { method: 'POST', body: JSON.stringify({ files }) }).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); code.result(await r.json()); }).catch((e) => code.result({ ok: false, log: `error: ${e.message}`, diagnostics: [], seconds: 0 })); });
const linkPanel = new LinkPanel((m) => link.send(m)), model = new ModelPanel(), metrics = new MetricsPanel((m) => link.send(m));
const PANELS: Partial<Record<Stop, HTMLElement>> = { liaison: linkPanel.root, carte: code.root, modele: model.root, mesures: metrics.root };
Object.values(PANELS).forEach((el) => { el.hidden = true; $('#panels').append(el); });

// ------------------------------------------------------------------ the guidance strip: five stops, one moving stage
const path = new Path((s) => { location.hash = s; });
const enter = (to: Stop, text: string) => h('button', { class: 'enter', 'aria-label': `Aller à ${text}`, onclick: () => { location.hash = to; } }, h('span', {}, text, icon('open') as unknown as Node));
const fold = () => h('button', { class: 'round shrink', title: 'Réduire cette fenêtre', 'aria-label': 'Réduire cette fenêtre', onclick: () => { pipOn = false; arrange(true); } }, icon('shrink') as unknown as Node);
const enterWorld = enter('monde', 'Monde'), enterBench = enter('carte', 'Carte'), unfold = h('button', { id: 'unfold', onclick: () => { pipOn = true; arrange(true); } }); worldPane.append(enterWorld, fold()); benchPane.append(enterBench, fold()); stage.append(unfold);
let shown: Record<'world' | 'bench', Rect | null> = { world: null, bench: null }, shot: BenchShot | '' = '', mainPane: 'world' | 'bench' | null = null;
/** Puts the two views and the panel where this stop wants them. The view that takes the stage is already there, under the one that shrinks. */
function arrange(move: boolean): void {
  const W = stage.clientWidth, H = stage.clientHeight; if (!W || !H) return; const p = place(stop, W, H, pipOn), was = mainPane; mainPane = p.main;
  stage.classList.toggle('still', !move);
  for (const [name, pane, inside] of [['world', worldPane, enterWorld], ['bench', benchPane, enterBench]] as const) {
    const r = p[name], small = p.main !== name; pane.hidden = !r; inside.hidden = !small; (inside.nextElementSibling as HTMLElement).hidden = p.pip !== name; pane.classList.toggle('small', small); pane.classList.toggle('window', p.pip === name);
    if (r) { pane.classList.toggle('still', !shown[name] || (p.main === name && was !== name)); pane.style.cssText = `left:${r[0]}px;top:${r[1]}px;width:${r[2]}px;height:${r[3]}px`; }
    shown[name] = r;
  }
  mediaBox.style.cssText = worldPane.style.cssText; mediaBox.classList.toggle('still', worldPane.classList.contains('still'));
  const [x, y, w, hh] = p.panel, box = $('#panels'); box.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${hh}px`; box.style.setProperty('--w', `${w}px`);
  bench.enabled = p.main === 'bench'; bench.controls.enabled = bench.enabled; if (!bench.enabled) { bench.cancel(); bench.select(null); hintBox.hidden = true; } world.controls.enabled = p.main === 'world' && world.mode !== 'poitrine'; worldPane.tabIndex = p.main === 'world' ? 0 : -1;
  bench.bare = stop === 'modele'; unfold.hidden = pipOn || !p.pip; unfold.textContent = p.pip === 'bench' ? 'Afficher la carte' : 'Afficher le monde'; unfold.style.right = `${p.pip === 'bench' ? 22 : W - (p.bench?.[2] ?? 0) + 22}px`;
  if (p.bench && (p.shot !== shot || !move)) { bench.view(p.shot, !move || shot === '', p.bench[2] / p.bench[3]); shot = p.shot; }
}
let leaving: ReturnType<typeof setTimeout> | undefined;
function goTo(next: Stop, move = true): void {
  const from = STOPS.findIndex((s) => s.id === stop), to = STOPS.findIndex((s) => s.id === next); if (next === stop && move) return;
  stop = next; stage.dataset.stop = next; $('#panels').style.setProperty('--sens', String(Math.sign(to - from) || 1)); clearTimeout(leaving);
  const sweep = () => { for (const [id, el] of Object.entries(PANELS)) el.hidden = id !== next; }; if (next === 'monde' && move) leaving = setTimeout(sweep, 640); else sweep();      // the panel is still full while it slides away
  arrange(move); path.show(next); document.title = `${STOPS[to].name} · VisionGuide`; keys.clear();
  if (next === 'mesures') void metrics.refresh(); if (next === 'carte') { code.shown(); drawChecklist(); } if (next === 'monde') worldPane.focus({ preventScroll: true });
}
const fromHash = (): Stop => STOPS.find((s) => s.id === location.hash.slice(1))?.id ?? 'monde'; addEventListener('hashchange', () => goTo(fromHash()));

// ------------------------------------------------------------------ bench tools
const add = h('select', { 'aria-label': 'Ajouter une pièce', onchange: () => { const v = add.value; add.value = ''; const [type, x] = v.split('/'); if (type) bench.add({ type: type as never, ...(type === 'led' ? { color: x } : type === 'resistor' ? { ohms: Number(x) } : {}) }); } },
  ...[['', 'Ajouter une pièce…'], ['led/green', 'LED verte'], ['led/orange', 'LED orange'], ['led/red', 'LED rouge'], ['resistor/220', 'Résistance 220 Ω'], ['resistor/1000', 'Résistance 1 kΩ'], ['resistor/2000', 'Résistance 2 kΩ'], ['buzzer', 'Buzzer piézo'], ['vibrator', 'Vibreur (module)'], ['hcsr04', 'Capteur HC-SR04'], ['breadboard', "Plaque d'essai"]].map(([v, t]) => h('option', { value: v }, t)));
const key = (name: string, label: string, title: string, onclick: () => void) => h('button', { class: 'round', title, 'aria-label': label, onclick }, icon(name) as unknown as Node);
const undo = key('undo', 'Annuler', 'Annuler (Ctrl + Z)', () => store.undo()), redo = key('redo', 'Rétablir', 'Rétablir (Ctrl + Y)', () => store.redo());
const del = key('bin', 'Supprimer', 'Supprimer (Suppr)', () => bench.remove()), rot = key('turn', 'Tourner', 'Tourner (R)', () => bench.rotate()), swap = h('button', { class: 'primary', onclick: () => { if (bench.selection) link.send({ t: 'replace', part: bench.selection.id }); } }, 'Remplacer la LED');
const swatches = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Couleur du câble' }, ...WIRE_COLORS.map((c, i) => h('button', { style: `background:${c}`, 'aria-label': `Couleur ${i + 1}`, onclick: () => bench.recolor(c) })));
$('#tools').append(add, undo, redo, h('button', { onclick: () => store.replace(reference()) }, 'Câblage de référence'), h('button', { onclick: () => store.replace(unplugged()) }, 'Tout débrancher'), rot, del, swap, swatches);
$('#benchviews').append(...([['trois-quarts', 'Établi'], ['dessus', 'Dessus'], ['puce', 'Puce']] as const).map(([v, t]) => h('button', { onclick: () => bench.view(v) }, t)));
function drawTools(): void {
  const s = bench.selection, p = s?.kind === 'part' ? store.part(s.id) : null; undo.disabled = !store.canUndo; redo.disabled = !store.canRedo;
  del.hidden = !s || p?.type === 'esp32'; rot.hidden = !p; swatches.hidden = s?.kind !== 'wire'; swap.hidden = !(p?.type === 'led' && io?.burnt.includes(p.id));
}
bench.onSelect = drawTools;
const hintBox = $('#hint'); bench.onHint = (t, x, y) => { hintBox.hidden = !t; hintBox.textContent = t; const w = hintBox.offsetWidth; hintBox.style.transform = `translate(${Math.max(4, Math.min(benchPane.clientWidth - w - 4, x + 14))}px, ${Math.max(4, y - 32)}px)`; };
store.onChange = () => { bench.sync(); drawTools(); link.send({ t: 'circuit', data: store.data }); };

const EXPECT: { gpio: number; match: string; name: string; pin: string; ends: () => [string, string] | null }[] = [
  [5, 'TRIG', 'HC-SR04 TRIG', 'hcsr04', 'TRIG', 'PIN_TRIG'], [18, 'ECHO', 'HC-SR04 ECHO', 'hcsr04', 'ECHO', 'PIN_ECHO'], [25, 'Buzzer', 'Buzzer', 'buzzer', '+', 'PIN_BUZZER'], [33, 'Vibreur', 'Vibreur', 'vibrator', 'IN', 'PIN_VIBREUR'], [26, 'LED verte', 'LED verte', 'green', 'A', 'PIN_LED_VERTE'], [27, 'LED orange', 'LED orange', 'orange', 'A', 'PIN_LED_ORANGE'], [14, 'LED rouge', 'LED rouge', 'red', 'A', 'PIN_LED_ROUGE'],
].map(([gpio, match, name, type, leg, pin]) => ({ gpio: gpio as number, match: match as string, name: name as string, pin: pin as string, ends: () => { const p = store.data.parts.find((q) => q.type === type || q.color === type); return p ? [`esp:${gpio}`, p.plugs?.[leg as string] ?? `${p.id}:${leg}`] : null; } }));
let issues: Issue[] = [];
function drawChecklist(): void {
  const box = $('#checklist'), open = (box.querySelector('details') as HTMLDetailsElement | null)?.open ?? benchPane.clientWidth > 960;
  const ok = (e: (typeof EXPECT)[number]) => links.some((l) => l.gpio === e.gpio && l.text.includes(e.match)), n = EXPECT.filter(ok).length, bad = issues.filter((i) => i.level !== 'info');
  box.replaceChildren(h('details', open ? { open: true } : {}, h('summary', {}, n === EXPECT.length ? 'Câblage complet : 7 liaisons' : `Câblage : ${n} liaisons sur ${EXPECT.length}`), h('ul', {}, ...EXPECT.map((e) => {
    const good = ok(e), other = links.find((l) => l.text.includes(e.match)); const b = h('button', { onpointerenter: () => bench.point(e.ends()), onpointerleave: () => bench.point(null), onfocus: () => bench.point(e.ends()), onblur: () => bench.point(null), onclick: () => code.find(e.pin), title: `Voir ${e.pin} dans le programme` }, h('span', { class: good ? 'good' : 'ring' }, good ? icon('check') as unknown as Node : ''), h('span', {}, e.name), h('span', { class: other && !good ? 'num bad' : 'num muted' }, good ? `GPIO ${e.gpio}` : other ? `${other.gpio} au lieu de ${e.gpio}` : `→ GPIO ${e.gpio}`)); return h('li', {}, b); }))),
    ...bad.map((i) => h('p', { class: 'issue', 'data-level': i.level }, i.text)));
}

// ------------------------------------------------------------------ world tools
const drawSource = seg<Source>($('#sources'), [['monde', 'Monde 3D'], ['video', 'Vidéo'], ['webcam', 'Webcam']], () => source, (v) => { void setSource(v); });
seg<CamMode>($('#cams'), [['suivre', 'Suivre'], ['plan', 'Plan'], ['poitrine', 'Caméra']], () => world.mode, (v) => { world.setMode(v); world.controls.enabled = mainPane === 'world' && v !== 'poitrine'; });
const pickFile = h('input', { type: 'file', accept: 'video/*', hidden: true, onchange: () => { const f = pickFile.files?.[0]; if (f) void open('video', () => media.file(f)); } }); document.body.append(pickFile);
const note = h('p', { role: 'status' }); mediaBox.append(note);
const WHY: Record<MediaError, [video: string, webcam: string]> = {
  refused: ['', `Ce navigateur bloque la webcam. Autorisez la caméra pour cette page, ou ouvrez ${location.origin} dans Chrome ou Edge.`], absent: ['La vidéo de démonstration est introuvable (web/dist/demo).', "Aucune webcam n'est branchée."],
  busy: ['', 'La webcam ne répond pas. Une autre application (Teams, Zoom…) l\'utilise peut-être.'], unreadable: ['Ce navigateur ne sait pas lire cette vidéo. Exportez-la en MP4 (H.264) ; les vidéos d\'iPhone sont souvent en HEVC.', ''],
};
let failure: MediaError | null = null, fence = 0;
/** Another source of images: answers to the images already sent no longer describe what is on screen. */
function forget(): void { fence = seq; latest = null; drawDecision(); cmBox.textContent = '–'; for (const c of [px64, $<HTMLCanvasElement>('#px16')]) c.getContext('2d')!.clearRect(0, 0, c.width, c.height); }
/** Opens a video or the webcam, and says plainly why when there is no image. */
async function open(v: 'video' | 'webcam', start: () => Promise<MediaError | null>): Promise<void> {
  failure = null; note.textContent = v === 'webcam' ? 'Autorisez la caméra dans la fenêtre du navigateur…' : 'Ouverture de la vidéo…'; const opening = start(); forget(); drawReal();      // start() has already closed the previous source
  const e = await opening; if (source !== v) return; failure = e; if (e) drawDecision(); note.textContent = e ? WHY[e][v === 'video' ? 0 : 1] : ''; drawReal();
}
async function setSource(v: Source): Promise<void> {
  source = v; stage.dataset.source = v === 'monde' ? 'monde' : 'media'; mission.stop(); media.stop(); mediaBox.hidden = v === 'monde'; missionKey = ''; $('#cams').hidden = v !== 'monde'; $('#real').hidden = v === 'monde'; note.textContent = ''; drawSource(); drawMission();
  if (v === 'monde') forget(); else await open(v, () => (v === 'video' ? media.demo() : media.webcam()));
}
/** Own controls: the video lies under the 3D canvas, out of reach of the pointer. A paused image is still analysed. */
const videoPlay = h('button', { onclick: () => { if (media.video.paused) void media.video.play(); else media.video.pause(); } }), videoSeek = h('input', { type: 'range', min: 0, max: 1000, value: 0, oninput: () => { if (Number.isFinite(media.video.duration)) media.video.currentTime = (Number(videoSeek.value) / 1000) * media.video.duration; } });
const drawVideo = () => { const p = media.video.paused; videoPlay.replaceChildren(icon(p ? 'play' : 'pause'), p ? 'Lecture' : 'Pause'); }; media.video.onplay = media.video.onpause = drawVideo; drawVideo();
media.video.ontimeupdate = () => { if (Number.isFinite(media.video.duration) && document.activeElement !== videoSeek) videoSeek.value = String((media.video.currentTime / media.video.duration) * 1000); };
const kept: { image: Uint8Array | null } = { image: null };
const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function drawReal(): void {
  const box = $('#real'); if (source === 'monde') return;
  const out = h('output', {}, manualCm ? `${manualCm} cm` : "pas d'écho"), range = h('input', { type: 'range', min: 0, max: 400, step: 5, value: manualCm, oninput: () => { manualCm = Number(range.value); out.textContent = manualCm ? `${manualCm} cm` : "pas d'écho"; } });
  const kids: Node[] = [], another = (t: string, cls = '') => h('button', { class: cls, onclick: () => { pickFile.value = ''; pickFile.click(); } }, t);
  if (source === 'video' && media.track) {
    const jump = media.track.chapters.map((c) => h('button', { onclick: () => { media.video.currentTime = c.t; void media.video.play(); } }, h('span', { class: 'num' }, clock(c.t)), c.title));
    kids.push(h('strong', {}, 'Vidéo de démonstration'), h('div', { class: 'jumps' }, ...jump), h('label', {}, 'Position dans la vidéo', videoSeek), h('div', { class: 'pair' }, videoPlay, another('Ouvrir ma vidéo')));
  } else if (source === 'video') kids.push(h('label', {}, h('span', {}, 'Distance simulée : ', out), range), h('label', {}, 'Position dans la vidéo', videoSeek), videoPlay, another('Ouvrir une autre vidéo'), h('button', { onclick: () => { void open('video', () => media.demo()); } }, 'Vidéo de démonstration'));
  else if (failure) kids.push(h('button', { class: 'primary', onclick: () => { void open('webcam', () => media.webcam()); } }, 'Réessayer la webcam'), h('button', { onclick: () => { void setSource('video'); } }, 'Utiliser une vidéo'));
  else {
    kids.push(h('label', {}, h('span', {}, 'Distance simulée : ', out), range));
    const cls = h('select', {}, ...CLASSES.map((c, i) => h('option', { value: i }, c))), who = h('input', { placeholder: 'ex. etudiant1', value: localStorage.getItem('vg-who') ?? '' }), where = h('input', { placeholder: 'ex. couloir_B', value: localStorage.getItem('vg-where') ?? '' }), info = h('span', { class: 'muted' }, 'Collecte S5 : images 64×64 dans data/real.');
    const save = h('button', { class: 'primary', onclick: () => { if (!kept.image) return; localStorage.setItem('vg-who', who.value); localStorage.setItem('vg-where', where.value); const q = new URLSearchParams({ label: cls.value, person: who.value || 'inconnu', place: where.value || 'inconnu', distance: String(manualCm) }); void fetch(`/api/samples?${q}`, { method: 'POST', body: kept.image.slice() as unknown as BodyInit }).then((r) => r.json()).then((r) => { info.textContent = `Enregistré. Par classe : ${r.counts.join(' · ')}`; }).catch(() => { info.textContent = "L'image n'a pas été enregistrée."; }); } }, "Enregistrer l'image");
    kids.push(h('label', {}, 'Classe réelle', cls), h('label', {}, 'Personne', who), h('label', {}, 'Lieu', where), save, info);
  }
  box.replaceChildren(...kids);
}
const faults: [Fault, string][] = [['none', 'Propre'], ['cover', 'Masqué'], ['dark', 'Noir'], ['glare', 'Ébloui'], ['blur', 'Flou'], ['dirt', 'Sale'], ['tilt', 'Boîtier penché']], faultSel = $<HTMLSelectElement>('#fault');
faultSel.append(...faults.map(([v, t]) => h('option', { value: v }, t))); faultSel.onchange = () => { world.fault = faultSel.value as Fault; world.walker.slip = world.fault === 'tilt' ? -1.05 : 0; };

// ------------------------------------------------------------------ header
const demo = $<HTMLButtonElement>('#demo');
function runDemo(): void {
  if (mission.running) { mission.stop(); drawMission(); return; }
  if (source !== 'monde') void setSource('monde'); location.hash = 'monde';
  world.fault = 'none'; faultSel.value = 'none'; speaker.toggle(true); drawSound(); mission.start(); world.setMode('suivre'); drawMission();
}
demo.onclick = runDemo;
let missionKey = '', walked = false;
function drawMission(): void {
  const key = `${source}|${mission.running}|${mission.caption}|${walked}|${mission.steps.map((s) => s.state).join()}`; if (key === missionKey) return; missionKey = key;
  demo.replaceChildren(icon(mission.running ? 'stop' : 'play'), mission.running ? 'Arrêter la démonstration' : 'Lancer la démonstration'); demo.classList.toggle('on', mission.running); const c = $('#caption'), soft = !mission.caption; c.hidden = soft && (walked || source !== 'monde'); c.classList.toggle('soft', soft); c.textContent = mission.caption || 'Marchez avec Z Q S D ou les flèches';
  const ol = $('#steps'); ol.hidden = !mission.running && !mission.caption; ol.replaceChildren(...mission.steps.map((s) => h('li', { 'data-s': s.state }, (s.state === 'ok' ? icon('check') : s.state === 'fail' ? icon('cross') : sign(s.expect)) as unknown as Node, s.title)));
}
mission.onEnd = () => { drawMission(); setTimeout(() => { if (!mission.running) { mission.caption = ''; drawMission(); } }, 9000); };
const sound = $('#sound'); function drawSound(): void { sound.replaceChildren(icon(speaker.on ? 'sound' : 'mute')); sound.title = speaker.on ? 'Couper le buzzer' : 'Écouter le buzzer'; sound.setAttribute('aria-label', sound.title); sound.setAttribute('aria-pressed', String(speaker.on)); }
sound.onclick = () => { speaker.toggle(); drawSound(); };
const power = $('#power'), reset = $('#reset'); power.append(icon('power')); reset.append(icon('reset')); reset.title = 'Redémarrer (bouton EN de la carte)'; reset.setAttribute('aria-label', 'Redémarrer la carte'); power.onclick = () => link.send({ t: 'power', on: !boardOn }); reset.onclick = () => link.send({ t: 'reset' });
function drawPower(): void { power.title = boardOn ? 'Couper l\'alimentation USB' : 'Alimenter la carte'; power.setAttribute('aria-label', power.title); document.body.toggleAttribute('data-flow', boardOn); if (!boardOn) STOPS.forEach((s) => path.time(s.id, null)); }

// ------------------------------------------------------------------ time spent at each stop
const STAGES: (keyof Telemetry['stages'])[] = ['capture', 'gateway', 'uart', 'wait', 'inference'], smooth = STAGES.map(() => 0); let lastLatency = 0;
function drawLatency(t: Telemetry): void {
  STAGES.forEach((k, i) => { smooth[i] = smooth[i] ? smooth[i] * 0.88 + Math.min(t.stages[k], smooth[i] * 4 + 5) * 0.12 : t.stages[k]; }); const now = performance.now(); if (now - lastLatency < 250) return; lastLatency = now;
  const [capture, gateway, uart, wait, inference] = smooth; path.time('monde', capture); path.time('liaison', gateway + uart); path.time('carte', wait); path.time('modele', inference); path.time('mesures', smooth.reduce((a, b) => a + b, 0)); metrics.latency(smooth);
}

// ------------------------------------------------------------------ messages from the server
/** A page that has just been opened takes the board; one that merely reconnects does not. */
let piloting = false, opened = false;
link.onState = (on) => { $('#offline').classList.toggle('gone', on); if (!on && opened) $('#opening-text').textContent = 'Connexion au serveur perdue. Le calcul se fait sur ce PC : relancez start.bat dans le dossier du projet.'; if (on && !opened) { opened = true; link.send({ t: 'pilot' }); } if (!on) { piloting = false; boardOn = false; latest = null; speaker.set(0, 0); } };
link.on('pilot', (m) => { piloting = m.you; $('#other').hidden = piloting; if (piloting) link.send({ t: 'circuit', data: store.data }); else { mission.stop(); speaker.set(0, 0); } }); $('#take').onclick = () => link.send({ t: 'pilot' });
link.on('hello', (m) => { code.clear(); code.load(m.files as Record<string, string>); model.hello(m); linkPanel.setBaud(m.baud as number); });
link.on('board', (m) => { boardOn = m.state === 'on'; const c = $('#board'); c.dataset.state = m.state; c.title = c.textContent = m.state === 'on' ? 'Carte en marche' : m.detail || 'Carte éteinte'; drawPower(); bench.power(boardOn, sonarPart); if (!boardOn) { latest = null; drawDecision(); } });
link.on('circuit', (m) => { issues = m.issues; links = m.links; sonarPart = m.sonar?.part ?? null; bench.issues = issues; bench.power(boardOn, sonarPart); drawChecklist(); });
let heardAt = -1e9, heard: Felt = null;
link.on('io', (m) => {
  io = m as unknown as Io; bench.io(io); const b = Object.values(io.buzzer).sort((x, y) => y.volume - x.volume)[0], v = Object.values(io.vibrator).some((x) => x > 0.2); if (piloting) speaker.set(b?.hz ?? 0, b?.volume ?? 0);
  if (b && b.volume > 0.15) { heard = [[2200, ESCALIER], [900, MUR], [1500, PERSONNE], [600, AUTRE]].reduce((a, q) => (Math.abs(q[0] - b.hz) < Math.abs(a[0] - b.hz) ? q : a))[1]; heardAt = performance.now(); } else if (v) { if (performance.now() - heardAt > 650) heard = 'unknown'; heardAt = performance.now(); }
  drawTools();
});
/** Beeps have gaps: what was heard stays true for a moment; AUTRE only beeps once per second. */
const felt = (): Felt => (performance.now() - heardAt < (heard === AUTRE ? 1150 : 620) ? heard : null);
link.on('baud', (m) => linkPanel.setBaud(m.value as number)); link.on('building', () => code.building()); link.on('build', (m) => code.result(m as never)); link.on('serial', (m) => code.print(m.us, m.line, m.kind));
link.on('packet', (m) => { bench.pulse(1); if (source === 'monde' || media.ready) gray($<HTMLCanvasElement>('#px16'), bytes(m.px), 16, 16, 127); linkPanel.packet(m); model.packet(m); drawPc(m.px); });
link.on('telemetry', (m) => { const t = m as unknown as Telemetry; if (t.seq <= fence) return; latest = t; bench.pulse(-1); drawDecision(); drawLatency(t); linkPanel.telemetry(t); model.telemetry(t); });
link.on('metrics', (m) => { metrics.metrics(m); model.metrics(m); });

const card = $('#decision'); let cardKey = '';
function drawDecision(): void {
  const t = latest, [pic, name, conf, truth] = [...card.children] as HTMLElement[], c = t ? t.decision : AUTRE, idle = source !== 'monde' && !media.ready, k = `${!!t}${c}${idle}`;
  if (k !== cardKey) { cardKey = k; card.style.setProperty('--k', CLASS_CSS[c]); card.style.setProperty('--kt', CLASS_TEXT[c]); pic.replaceChildren(sign(c)); name.textContent = t ? CLASSES[c] : idle ? "Pas d'image" : 'Carte muette'; name.dataset.short = t ? SHORT[c] : idle ? "Pas d'image" : 'Muette'; }
  if (!t) { conf.textContent = idle ? 'rien à analyser' : 'aucune réponse reçue'; truth.textContent = ''; return; }
  conf.textContent = `sûre à ${nb(t.confidence * 100)} %`; if (t.truth == null) { truth.textContent = ''; return; }
  const ok = t.decision === t.truth || (t.ambiguous && t.decision === t.alt); truth.textContent = ok ? 'C\'est juste' : `En réalité : ${CLASSES[t.truth]}`;
}
let lastPc = 0; const pcImg = h('canvas');
function drawPc(px: string): void {
  const now = performance.now(); if (benchPane.hidden || now - lastPc < 200) return; lastPc = now; const g = bench.pc.screen.getContext('2d')!; gray(pcImg, bytes(px), 16, 16, 127);
  g.fillStyle = '#ffc400'; g.fillRect(0, 0, 960, 540); g.fillStyle = '#0b0c12'; g.font = `700 46px ${SANS}`; g.fillText('Passerelle', 40, 74); g.font = `28px ${SANS}`; g.textAlign = 'right'; g.fillText('259 octets par image', 920, 72); g.textAlign = 'left';
  g.imageSmoothingEnabled = false; g.drawImage(pcImg, 40, 112, 388, 388); const t = latest; if (t) { g.fillStyle = `#${CLASS_HEX[t.decision].toString(16).padStart(6, '0')}`; g.beginPath(); g.roundRect(456, 112, 464, 118, 18); g.fill(); g.fillStyle = t.decision === MUR ? '#0b0c12' : '#fff'; g.font = `700 44px ${SANS}`; g.fillText(CLASSES[t.decision], 482, 187); g.fillStyle = '#0b0c12'; ([['Trame', nb(t.n)], ['Confiance', `${nb(t.confidence * 100)} %`], ['Inférence', `${nb(t.us / 1000, 1)} ms`], ['Au total', `${nb(t.total)} ms`]] as const).forEach(([a, b], i) => { g.font = `30px ${SANS}`; g.fillText(a, 462, 290 + i * 62); g.font = `700 36px ${SANS}`; g.fillText(b, 670, 290 + i * 62); }); }
  bench.pc.texture.needsUpdate = true;
}

// ------------------------------------------------------------------ keyboard
const typing = (e: Event) => (e.target as HTMLElement).closest?.('input, select, textarea, .cm-editor') != null;
addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); return; } if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Delete' || e.code === 'Backspace') bench.remove(); else if (e.code === 'Escape') { bench.cancel(); bench.select(null); } else if (e.code === 'KeyR') bench.rotate(); else if (/^Digit[1-5]$/.test(e.code)) location.hash = STOPS[Number(e.code.slice(5)) - 1].id;
  if (/^Key[WASDQE]$/.test(e.code) || (stop === 'monde' && e.code.startsWith('Arrow'))) { keys.add(e.code); walked = true; e.preventDefault(); if (mission.running) { mission.stop(); drawMission(); } }
});
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
function drive(dt: number): void {
  const k = (...c: string[]) => (c.some((x) => keys.has(x)) ? 1 : 0), f = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'), turn = k('KeyA', 'ArrowLeft') - k('KeyD', 'ArrowRight'), side = k('KeyE') - k('KeyQ');
  world.walker.move(f * (f < 0 ? 0.7 : 1.15), side * 0.7, turn * 1.7, dt);
}

// ------------------------------------------------------------------ loop
const lastSize = { w: 0, h: 0 };
function layout(): void { const w = stage.clientWidth, hh = stage.clientHeight; if (!w || !hh || (w === lastSize.w && hh === lastSize.h)) return; Object.assign(lastSize, { w, h: hh }); renderer.setSize(w, hh, false); arrange(false); }
new ResizeObserver(layout).observe(stage);
/** Makes the canvas transparent over a pane, so that the video underneath shows. */
function hole(pane: HTMLElement): void { const s = stage.getBoundingClientRect(), r = pane.getBoundingClientRect(); renderer.setScissor(r.left - s.left, s.bottom - r.bottom, r.width, r.height); renderer.setScissorTest(true); renderer.setClearColor(0, 0); renderer.clear(); }
/** Draws one view inside its pane, wherever the page has moved it. */
function paint(pane: HTMLElement, scene: THREE.Scene, cam: THREE.PerspectiveCamera): void {
  const s = stage.getBoundingClientRect(), r = pane.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return; const x = r.left - s.left, y = s.bottom - r.bottom, a = r.width / r.height;
  if (Math.abs(cam.aspect - a) > 1e-3) { cam.aspect = a; cam.updateProjectionMatrix(); } renderer.setViewport(x, y, r.width, r.height); renderer.setScissor(x, y, r.width, r.height); renderer.setScissorTest(true); renderer.render(scene, cam);
}
let before = performance.now(), due = 0, benchShadow = 0; const px64 = $<HTMLCanvasElement>('#px64'), cmBox = $('#cm');
function capture(): void {
  const t0 = performance.now(); let image: Uint8Array, cm: number, truth = null;
  if (source === 'monde') { renderer.shadowMap.needsUpdate = !!worldPane.hidden; const c = world.capture(); image = c.image; cm = c.cm; truth = c.truth; if (world.fault !== 'none') truth = { label: AUTRE, alt: AUTRE, ambiguous: false }; } else { if (!media.ready) return; const r = media.recorded; image = media.capture(); cm = r ? r.cm : manualCm; truth = r ? r.truth : null; kept.image = image; }
  link.frame(++seq, image, cm, performance.now() - t0, truth); gray(px64, image, 64, 64, 255); cmBox.textContent = cm > 0 ? `${nb(cm)} cm` : "pas d'écho";
}
function frame(now: number): void {
  requestAnimationFrame(frame); const dt = Math.min(0.05, (now - before) / 1000); before = now;
  if (source === 'monde') { if (mission.running) { mission.update(dt, link.open ? felt() : null); if (mission.fault !== world.fault && (mission.fault !== 'none' || faultSel.value === 'none')) world.fault = mission.fault; } else { if (world.fault !== faultSel.value) world.fault = faultSel.value as Fault; drive(dt); } drawMission(); world.tick(dt, latest ? CLASS_HEX[latest.decision] : 0x7b898f); }
  if (!benchPane.hidden) bench.tick(dt);
  if (piloting && now >= due) { due = Math.max(now - 30, due) + 1000 / FPS; capture(); }
  const drawBench = () => { if (benchPane.hidden) return; renderer.shadowMap.needsUpdate = bench.stale || now - benchShadow > 250; if (renderer.shadowMap.needsUpdate) { bench.stale = false; benchShadow = now; } paint(benchPane, bench.scene, bench.camera); };
  const drawWorld = () => { if (worldPane.hidden) return; if (source !== 'monde') { hole(worldPane); return; } renderer.shadowMap.needsUpdate = true; paint(worldPane, world.building.scene, world.active); };
  if (mainPane === 'world') { drawWorld(); drawBench(); } else { drawBench(); drawWorld(); }      // the small window is painted over the large one
}
goTo(fromHash(), false); layout(); drawTools(); drawChecklist(); drawDecision(); drawPower(); drawSound(); drawMission();
for (let i = 0; i < 3; i++) world.capture();      // compile the shaders before the first measured frame
link.connect(); requestAnimationFrame(frame);
/** Used by the automated browser check. */
Object.assign(window, { vg: { bench, groundTruth, world, mission, store, link, START_Z, get stop() { return stop; }, get latest() { return latest; }, media, get io() { return io; } } });
