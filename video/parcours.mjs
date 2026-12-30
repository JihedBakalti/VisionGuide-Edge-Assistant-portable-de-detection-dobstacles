// Enregistre un vrai passage du parcours guidé : ce que fait le marcheur, ce que répond la carte, ce qu'elle allume et fait sonner.
//   node video/parcours.mjs http://127.0.0.1:8395  [nom]  ->  video/captures/<nom>.webm et video/plans/<nom>.json
import { writeFileSync } from 'node:fs';
import { open, sleep } from './chrome.mjs';
const url = process.argv[2], prise = process.argv[3] ?? 'parcours', here = new URL('.', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const b = await open(url);
try {
  await b.until('window.vg && vg.latest && vg.latest.n > 20'); await sleep(1200);
  await b.run(`const L = window.L = { pas: [], reponses: [], signaux: [], images: [] }, w = vg.world, m = vg.mission, tick = w.tick.bind(w), upd = m.update.bind(m); let t = 0, s = '';
    w.tick = (dt, c) => { tick(dt, c); if (!m.running && !L.pas.length) return; t += dt; const k = w.walker, st = m.steps.map((x) => x.state).join(); L.pas.push([+dt.toFixed(5), +k.x.toFixed(4), +k.z.toFixed(4), +k.yaw.toFixed(4), +k.walked.toFixed(4), +k.speed.toFixed(3), Math.round(w.distance), c, st === s ? 0 : (s = st), m.fault === 'cover' ? 1 : 0]); };
    vg.link.on('telemetry', (x) => { if (L.pas.length) L.reponses.push([+t.toFixed(3), x.seq, x.raw, x.decision, x.confidence, x.distance, x.truth, x.total]); if (x.maps) L.images.push({ t: +t.toFixed(3), seq: x.seq, decision: x.decision, raw: x.raw, probs: x.probs, maps: x.maps, hidden: x.hidden }); });
    vg.link.on('packet', (x) => { if (L.pas.length) (L.px ??= []).push([+t.toFixed(3), x.seq, x.px]); }); let last = '';
    vg.link.on('io', (x) => { if (!L.pas.length) return; const v = { led: x.led, buzzer: x.buzzer, vibrator: x.vibrator, burnt: x.burnt, pins: x.pins }, k = JSON.stringify(v); if (k !== last) { last = k; L.signaux.push([+t.toFixed(3), v]); } });`);
  console.log('image', await b.rec()); await sleep(800); await b.cursor(); await b.click('#demo', 0.9);
  await b.until("!vg.mission.running && L.pas.length > 100", 150000); await sleep(1500);
  const n = await b.save(`${here}captures/${prise}.webm`), log = await b.run('return JSON.stringify({ ...L, bilan: vg.mission.steps.map((s) => [s.title, s.state, s.gap]) })'); writeFileSync(`${here}plans/${prise}.json`, log); const j = JSON.parse(log);
  console.log(`${(n / 1e6).toFixed(0)} Mo, ${j.pas.length} pas, ${j.reponses.length} réponses, ${j.signaux.length} signaux, ${j.images.length} images détaillées, ${j.pas.reduce((a, p) => a + p[0], 0).toFixed(1)} s`); console.log(j.bilan.map((x) => x.join(' ')).join('\n')); console.log('erreurs', b.errors);
} finally { await b.close(); }
