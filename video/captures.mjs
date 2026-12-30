// Filme l'application en direct, avec une vraie souris :  node video/captures.mjs http://127.0.0.1:8395 [prise...]
import { open, sleep } from './chrome.mjs';
const url = process.argv[2], want = process.argv.slice(3), here = new URL('.', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const b = await open(url), nav = (s) => `[data-stop="${s}"]`;
const go = async (s) => { await b.run(`location.hash = '${s}'`); await b.until(`vg.stop === '${s}'`); await sleep(1100); };
const trou = (id) => b.run(`const v = vg.bench.camera, t = vg.bench.terminals.find((x) => x.id === '${id}').p.clone().project(v), r = document.querySelector('#bench').getBoundingClientRect(); return [r.left + ((t.x + 1) / 2) * r.width, r.top + ((1 - t.y) / 2) * r.height]`);
const reperes = (sels) => b.run(`return Object.fromEntries(${JSON.stringify(Object.entries(sels))}.map(([k, s]) => { const e = document.querySelector(s); if (!e) return [k, null]; const r = e.getBoundingClientRect(); return [k, [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 1.5))]; }))`);
const PRISES = {
  accueil: async () => { await go('monde'); await b.rec(); await sleep(900); await b.click('#demo', 0.9); await b.move([640, 640], 0.8); await sleep(5200); await b.save(`${here}captures/accueil.webm`); await b.run("document.querySelector('#demo').click()"); },
  sources: async () => { await go('monde'); await b.rec(); await sleep(500); await b.click('texte:Vidéo', 0.8); await sleep(1500); await b.click('texte:Escalier descendant', 0.9); await sleep(3200); await b.save(`${here}captures/sources.webm`); await b.run("[...document.querySelectorAll('#sources button')][0].click()"); },
  liaison: async () => { await go('monde'); await b.run("document.querySelector('#demo').click()"); await sleep(1500); await b.rec(); await sleep(400); await b.click('texte:Liaison', 0.8); await sleep(4200); console.log('  liaison', JSON.stringify(await reperes({ panneau: '#panels', trame: '.panel canvas' }))); await b.save(`${here}captures/liaison.webm`); },
  fil: async () => {
    await go('carte'); await b.run("document.querySelector('#checklist details').open = true"); await sleep(600); await b.rec(); await sleep(500);
    const a = await trou('bb:j5'); await b.drag(a, [a[0] + 120, a[1] + 190], 1.0, 0.9); await b.until("document.querySelectorAll('#checklist li .good').length === 6"); await sleep(1900);
    b.mark('rebranche'); await b.drag(await trou('bb:j5'), await trou('esp:25'), 1.3, 0.8); await b.until("document.querySelectorAll('#checklist li .good').length === 7"); await sleep(1500);
    console.log('  fil', JSON.stringify(await reperes({ liste: '#checklist' }))); await b.save(`${here}captures/fil.webm`); await b.run("document.querySelector('#checklist details').open = false"); },
  code: async () => {
    await go('carte'); await b.run("const v = document.querySelector('.cm-content').cmTile?.view ?? document.querySelector('.cm-content').cmView.view, i = v.state.doc.toString().indexOf('constexpr float SEUIL_CONFIANCE'); v.dispatch({ selection: { anchor: i } }); const l = v.lineBlockAt(i); v.scrollDOM.scrollTop = l.top - 70;"); await sleep(700);
    const val = await b.run("const v = document.querySelector('.cm-content').cmTile?.view ?? document.querySelector('.cm-content').cmView.view, i = v.state.doc.toString().indexOf('0.75f'), a = v.coordsAtPos(i), z = v.coordsAtPos(i + 5); return [a.left + 1, z.left + 1, (a.top + a.bottom) / 2]");
    await b.rec(); await sleep(500); await b.drag([val[0], val[2]], [val[1], val[2]], 0.5, 0.9); b.mark('selection'); await sleep(500);
    for (const c of '0.78f') { await b.send('Input.dispatchKeyEvent', { type: 'char', text: c }); await sleep(110); } b.mark('tape'); await sleep(500);
    await b.click('.code .primary', 0.8); await b.until("document.querySelector('.code .good')?.textContent.includes('Téléversé')", 40000); b.mark('televerse'); await sleep(2600);
    console.log('  code', val, JSON.stringify(await reperes({ editeur: '.editor', console: '.console-box', bouton: '.code .primary' })), await b.run("return document.querySelector('.code .good').textContent")); await b.save(`${here}captures/code.webm`);
    await b.run("[...document.querySelectorAll('.code button')].find((x) => x.textContent.includes('original')).click()"); await sleep(400); await b.until("document.querySelector('.code .good')?.textContent.includes('Téléversé')", 40000); },
  modele: async () => { await go('monde'); await b.run("if (!vg.mission.running) document.querySelector('#demo').click()"); await sleep(2500); await go('modele'); await b.rec(); await sleep(5200); console.log('  modele', JSON.stringify(await reperes({ panneau: '#panels', flux: '.flow', chiffres: '.figures' }))); await b.save(`${here}captures/modele.webm`); },
  mesures: async () => { await go('modele'); await b.rec(); await sleep(400); await b.click('texte:Mesures', 0.8); await sleep(4200); console.log('  mesures', JSON.stringify(await reperes({ panneau: '#panels' }))); await b.save(`${here}captures/mesures.webm`); },
};
try {
  await b.until('window.vg && vg.latest && vg.latest.n > 20'); await sleep(900); await b.rec(); await b.save(`${here}captures/amorce.webm`); await b.cursor();
  for (const p of want.length ? want : Object.keys(PRISES)) { const t = Date.now(); try { await PRISES[p](); } catch (e) { console.log('ÉCHEC', p, String(e).slice(0, 200)); continue; } console.log(p, ((Date.now() - t) / 1000).toFixed(1), 's', JSON.stringify(b.marks)); }
  console.log('erreurs', b.errors);
} finally { await b.close(); }
