// Essai complet dans un vrai navigateur : node tests/e2e.mjs [navigation|accessibilite|parcours|cablage|code|sources|departs] [--captures dossier] [--url http://127.0.0.1:8321]
// Sans --url, l'essai lance son propre serveur sur un port libre et l'arrête à la fin.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, sleep } from './browser.mjs';

const args = process.argv.slice(2), opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const shots = opt('--captures', ''), only = args.find((a) => ['navigation', 'accessibilite', 'parcours', 'cablage', 'code', 'sources', 'departs'].includes(a));
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0, url = opt('--url', ''), server = null;
if (!url) {
  const port = await new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  server = spawn('python', ['-X', 'utf8', fileURLToPath(new URL('../lancer.py', import.meta.url)), '--sans-navigateur', '--port', String(port)], { stdio: 'inherit' }); url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100 && !(await fetch(`${url}api/health`).catch(() => null)); i++) await sleep(200);
}
const check = (ok, text, detail = '') => { console.log(`${ok ? '  ok   ' : '  ÉCHEC'} ${text}${detail ? ` (${detail})` : ''}`); if (!ok) failed++; };
const b = await open(url, { width: 1600, height: 900 }), shot = (n) => (shots ? b.shot(`${shots}/${n}.png`) : null);
const EMPTY = [500, 850];        // un endroit vide de l'établi vu de dessus
const go = async (stop) => { await b.run(`document.querySelector('#path [data-stop=${stop}]').click()`); await b.until(`vg.stop==='${stop}'`); await sleep(900); };
const LINKS = "[...document.querySelectorAll('#checklist li .good')].length";
/** Position à l'écran d'une borne de l'établi. */
const at = (t) => b.run(`const [id]=${JSON.stringify(t)}.split(':');vg.bench.camera.updateMatrixWorld();const q=vg.bench.terminals.find((k)=>k.id===${JSON.stringify(t)}).p.clone().project(vg.bench.camera),r=vg.bench.pane.getBoundingClientRect();return [r.left+(q.x+1)/2*r.width,r.top+(1-q.y)/2*r.height]`);

const scenarios = {
  async accessibilite() {
    const CONTRAST = `const ink=Object.assign(document.createElement('canvas'),{width:1,height:1}).getContext('2d',{willReadFrequently:true}),rgb=(c)=>{ink.clearRect(0,0,1,1);ink.fillStyle=c;ink.fillRect(0,0,1,1);return [...ink.getImageData(0,0,1,1).data]},lum=(v)=>{const l=v.slice(0,3).map(x=>x/255).map(x=>x<=.03928?x/12.92:((x+.055)/1.055)**2.4);return .2126*l[0]+.7152*l[1]+.0722*l[2]};let n=0;const bad=[];
      for(const e of document.querySelectorAll('header *,nav *,.panel:not([hidden]) *,.pane *')){if(!e.getClientRects().length||e.closest('.bytes,.cm-editor,svg,:disabled,.maps')||![...e.childNodes].some(t=>t.nodeType===3&&t.textContent.trim()))continue;
        let p=e.closest('#path [aria-current]')?document.querySelector('.here'):e,bg;while(p&&!bg){const v=rgb(getComputedStyle(p).backgroundColor);if(v[3]>230)bg=v;p=p.parentElement}if(!bg)continue;const a=lum(rgb(getComputedStyle(e).color)),q=lum(bg),c=(Math.max(a,q)+.05)/(Math.min(a,q)+.05);n++;if(c<4.5)bad.push(e.textContent.trim().slice(0,24)+' '+c.toFixed(1))}return {n,bad:[...new Set(bad)]}`;
    const FOCUS = "const e=document.activeElement;if(e===document.body)return null;const c=getComputedStyle(e),q=e.getBoundingClientRect();return {code:!!e.closest('.cm-editor'),name:(e.textContent.trim()||e.getAttribute('aria-label')||e.title||e.labels?.[0]?.textContent||'').slice(0,24),ok:c.outlineStyle!=='none'&&parseFloat(c.outlineWidth)>=2&&q.width>0}";
    await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    for (const s of ['monde', 'liaison', 'carte', 'modele', 'mesures']) { await go(s); const c = await b.run(CONTRAST); check(c.n > 10 && !c.bad.length, `« ${s} » : textes lisibles, contraste d'au moins 4,5:1`, c.bad.join(', ') || `${c.n} textes`);
      await b.run('document.activeElement.blur()'); let n = 0; const bad = [];
      for (let k = 0; k < 45; k++) { for (const type of ['rawKeyDown', 'keyUp']) await b.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); const e = await b.run(FOCUS); if (!e || e.code) break; n++; if (!e.ok || !e.name) bad.push(e.name || 'sans nom'); }
      check(n > 5 && !bad.length, `« ${s} » : chaque commande a un nom et se voit au clavier`, bad.join(', ') || `${n} commandes`); }
  },
  async navigation() {
    const state = () => b.run("const vis=(e)=>e&&!e.hidden&&e.getBoundingClientRect().width>0;return {stop:vg.stop,here:document.querySelector('#path [aria-current]').dataset.stop,panels:[...document.querySelectorAll('.panel')].filter(vis).length,world:vis(document.querySelector('#world')),bench:vis(document.querySelector('#bench')),plate:Math.abs(document.querySelector('.here').getBoundingClientRect().x-document.querySelector('#path [aria-current]').getBoundingClientRect().x),wide:document.documentElement.scrollWidth-innerWidth,ms:document.querySelector('#path [aria-current] .ms').textContent}");
    for (const s of ['liaison', 'carte', 'modele', 'mesures', 'monde']) { await go(s); const q = await state(); check(q.here === s && q.panels === (s === 'monde' ? 0 : 1) && q.world && q.bench && q.plate < 2 && q.wide <= 0 && q.ms !== '–', `arrêt « ${s} » : les deux vues 3D restent visibles`, q.ms); }
    await b.run("document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit4',key:'4',bubbles:true}))"); check(await b.until("vg.stop==='modele'").catch(() => false), 'la touche 4 mène au modèle'); await b.run('history.back()'); check(await b.until("vg.stop==='monde'"), 'le bouton Précédent du navigateur revient en arrière');
    await b.run("document.querySelector('#decision .why').click()"); check(await b.until("vg.stop==='modele'"), '« Pourquoi ? » ouvre le réseau'); await sleep(900); const n = await b.run('return vg.latest.n'); await sleep(700);
    check(await b.run(`return vg.latest.n>${n}+5`), 'la carte continue de répondre'); check(await b.run("return document.querySelectorAll('.maps canvas').length>50"), 'les couches du réseau sont affichées'); await b.run("document.querySelector('#world .enter').click()"); check(await b.until("vg.stop==='monde'"), 'la petite fenêtre ramène au monde');
  },
  async cablage() {
    await go('carte'); await b.run("document.querySelector('#checklist details').open=true;[...document.querySelectorAll('#tools button')].find(x=>x.textContent.startsWith('Câblage')).click();[...document.querySelectorAll('#benchviews button')][1].click()"); await sleep(1400);
    check(await b.until(`${LINKS}===7`), 'câblage de référence : 7 liaisons reconnues'); await shot('cablage-reference');
    await b.drag(await at('esp:25'), EMPTY); check(await b.until(`${LINKS}===6`), 'débrancher un câble en le tirant');
    check(await b.until("!vg.store.data.wires.some(w=>w.a==='esp:25'||w.b==='esp:25')"), 'le câble a disparu du circuit');
    await b.drag(await at('esp:25'), await at('bb:j5')); check(await b.until(`${LINKS}===7`), 'rebrancher en glissant de borne à borne');
    await b.drag(await at('esp:25'), EMPTY); await b.until(`${LINKS}===6`);
    await b.click(...(await at('esp:32'))); await b.click(...(await at('bb:j5'))); await b.until("vg.store.data.wires.some(w=>w.a==='esp:32')");
    check(await b.until("[...document.querySelectorAll('#checklist li')].some(l=>l.textContent.includes('32 au lieu de 25'))"), 'deux clics posent un câble, et la mauvaise broche est signalée'); await shot('cablage-mauvaise-broche');
    await b.run("for(let i=0;i<4;i++)vg.store.undo()"); check(await b.until(`${LINKS}===7`), 'annuler ramène le câblage correct');
    await b.run("vg.store.edit(d=>d.wires.push({id:'cc',a:'esp:5V',b:'esp:GND.2',color:'#c8322b'}))"); check(await b.until("document.querySelector('#board').dataset.state==='fault'"), 'court-circuit 5 V / GND : la carte se coupe'); await shot('court-circuit');
    await b.run('vg.store.undo()'); check(await b.until("document.querySelector('#board').dataset.state==='on'"), 'la carte redémarre une fois le court-circuit retiré');
    await b.run("vg.store.edit(d=>{d.wires=d.wires.filter(w=>w.a!=='esp:26'&&w.b!=='esp:26');d.wires.push({id:'x1',a:'esp:5V',b:'bb:a5',color:'#c8322b'})})"); await sleep(700);
    check(await b.run("return vg.io.burnt.includes('led_v')||[...document.querySelectorAll('.issue')].some(i=>i.textContent.includes('grille'))"), 'LED directement sur le 5 V : elle grille'); await shot('led-grillee');
    await b.run('vg.store.undo()'); await b.run("vg.link.send({t:'replace',part:'led_v'})"); check(await b.until(`${LINKS}===7`), 'LED remplacée');
  },
  async code() {
    await go('carte');
    const edit = (from, to) => b.run(`const v=document.querySelector('.cm-content').cmTile?.view??document.querySelector('.cm-content').cmView.view,d=v.state.doc.toString(),i=d.indexOf(${JSON.stringify(from)});if(i<0)throw new Error('texte absent');v.dispatch({changes:{from:i,to:i+${from.length},insert:${JSON.stringify(to)}}});document.querySelector('.code .primary').click()`);
    await edit('constexpr uint8_t PIN_BUZZER = 25;', 'constexpr uint8_t PIN_BUZZER = 25'); check(await b.until("document.querySelector('.code .bad')?.textContent.includes('erreur')", 40000), 'erreur de syntaxe signalée'); check(await b.run("return document.querySelectorAll('.cm-lint-marker-error').length>0"), "l'erreur est marquée dans l'éditeur"); await shot('erreur-compilation');
    await edit('constexpr uint8_t PIN_BUZZER = 25', 'constexpr uint8_t PIN_BUZZER = 32;'); check(await b.until("document.querySelector('.code .good')?.textContent.includes('Téléversé')", 40000), 'programme modifié téléversé');
    await b.until('vg.latest&&vg.latest.n>5', 20000); await b.run("document.querySelector('#fault').value='cover';document.querySelector('#fault').onchange()"); await b.until('vg.latest.decision===4'); await sleep(1500);
    check(await b.run("const t=performance.now();while(performance.now()-t<1600){if(vg.io.buzzer.buz.volume>0.1)return false;await new Promise(r=>setTimeout(r,20))}return true"), 'buzzer muet : le code pilote GPIO 32 mais le câble est sur 25');
    await b.run("document.querySelector('#fault').value='none';document.querySelector('#fault').onchange();[...document.querySelectorAll('.code button')].find(x=>x.textContent.includes('original')).click()"); await sleep(500);
    check(await b.until("document.querySelector('.code .good')?.textContent.includes('Téléversé')&&document.querySelector('.cm-content').textContent.length>0", 40000), 'programme original rétabli');
  },
  async sources() {
    // une vidéo filmée dans le monde 3D, à la place de la caméra de poitrine, puis relue comme un fichier de l'utilisateur
    await go('monde'); await b.run("document.querySelector('#bench .shrink').click();document.querySelectorAll('#cams button')[2].click()"); await sleep(600);
    // Chrome livre parfois un premier enregistrement vide (codeur pas encore prêt) : on recommence jusqu'à avoir des images
    const clip = Buffer.from(await b.run("const flux=document.querySelector('canvas').captureStream(30);let blob;for(let essai=0;essai<4;essai++){const r=new MediaRecorder(flux,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:4e6}),c=[];r.ondataavailable=e=>c.push(e.data);const fin=new Promise(k=>r.onstop=k);r.start();await new Promise(k=>setTimeout(k,2000));r.stop();await fin;blob=new Blob(c);if(blob.size>20000)break}const u=new Uint8Array(await blob.arrayBuffer());let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s)"), 'base64');
    const dir = mkdtempSync(join(tmpdir(), 'vg_clip_')), file = join(dir, 'couloir.webm'); writeFileSync(file, clip); await b.choose(file);
    await b.click(...(await b.run("const r=document.querySelectorAll('#sources button')[1].getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]")));
    check(await b.until("document.querySelector('#media video').videoWidth>0&&!document.querySelector('#media video').paused", 15000), 'vidéo ouverte et lue', `${(clip.length / 1024).toFixed(0)} Ko`); await b.until('vg.latest&&vg.latest.truth===null', 15000); await sleep(1500);
    check(await b.run('return vg.latest.same&&vg.latest.decision===0'), 'le couloir filmé est reconnu : voie libre', await b.run('return (vg.latest.confidence*100).toFixed(0)+" %"')); await shot('video');
    await b.run("[...document.querySelectorAll('#real button')].find(x=>x.textContent==='Pause').click()"); await sleep(400); const n = await b.run('return vg.latest.n'); await sleep(700); check(await b.run(`return document.querySelector('#media video').paused&&vg.latest.n>${n}+5`), 'vidéo en pause : l\'image arrêtée reste analysée'); rmSync(dir, { recursive: true, force: true });
    await b.run("document.querySelector('#unfold').click();document.querySelectorAll('#cams button')[0].click()");
    await b.run("document.querySelectorAll('#sources button')[2].click()"); check(await b.until("document.querySelector('#media video').videoWidth>0", 15000), 'webcam ouverte');
    await b.run('vg.mark=vg.latest?.n??0'); check(await b.until('vg.latest&&vg.latest.truth===null&&vg.latest.n>5', 15000), 'les images de la webcam passent par la carte'); await shot('webcam');
    await b.run("document.querySelectorAll('#sources button')[0].click()"); check(await b.until('vg.latest.truth!==null'), 'retour au monde 3D');
    for (const f of ['cover', 'dark', 'glare', 'blur']) { await b.run(`document.querySelector('#fault').value='${f}';document.querySelector('#fault').onchange()`); await sleep(900); const r = await b.run('return [vg.latest.decision,vg.latest.confidence]'); check(r[0] === 4, `défaut « ${f} » reconnu comme AUTRE`, `classe ${r[0]}, ${(r[1] * 100).toFixed(0)} %`); }
    await b.run("document.querySelector('#fault').value='none';document.querySelector('#fault').onchange()");
  },
  // la démonstration doit réussir où que soient les passants : 30 départs en accéléré, une seconde d'écart (les passants font l'aller-retour en 30 s),
  // avec une carte qui voit juste mais répond en 0,6 s, comme la vraie quand quelqu'un arrive de côté
  async departs() {
    const r = await b.run(`const {mission:m,world:w,groundTruth}=vg,fails=[],start=new Map(w.building.pacers.map(p=>[p,{t:p.t,dir:p.dir}]));let worst=0;
      for(let k=0;k<30;k++){m.start();for(const p of w.building.pacers)Object.assign(p,start.get(p));for(let t=0;t<k;t+=.05)w.building.update(.05);let t=0,due=0;const heard=[];
        while(m.running&&t<200){if(t>=due){due+=1/12;heard.push([t+.6,m.fault==='cover'?4:groundTruth(w.walker.camera(),w.building.colliders).label]);}
          while(heard.length>1&&heard[1][0]<=t)heard.shift();m.update(1/30,heard[0][0]<=t?heard[0][1]:null);w.building.update(1/30);t+=1/30;}
        worst=Math.max(worst,t);const bad=m.steps.filter(s=>s.state!=='ok').map(s=>s.id);if(bad.length||m.running)fails.push(k+' s : '+(bad.join('+')||'bloqué'));}
      m.stop();return {fails,worst}`);
    check(!r.fails.length, 'six situations sur six pour 30 positions des passants', r.fails.length ? `${r.fails.length} échecs, ${r.fails.slice(0, 6).join(' ; ')}` : `au plus ${r.worst.toFixed(0)} s de marche`);
  },
  async parcours() {
    await b.run("vg.link.send({t:'metrics.reset'});document.querySelector('#demo').click()"); let done = 0;
    for (const end = Date.now() + 130000; Date.now() < end; ) { await sleep(250); const s = await b.run('return [vg.mission.running,vg.mission.steps.filter(s=>s.state!=="todo"&&s.state!=="now").length]'); if (s[1] !== done) { done = s[1]; await shot(`parcours-${done}`); } if (!s[0]) break; }
    for (const s of await b.run('return vg.mission.steps')) check(s.state === 'ok', s.title, s.gap ? `arrêt à ${s.gap.toFixed(2)} m` : ''); await go('mesures'); await shot('parcours-mesures');
    console.log('  bilan  ', await b.run("return [...document.querySelectorAll('.tile')].map(t=>t.children[0].textContent+' '+t.children[1].textContent).join(' | ')"));
  },
};
const t0 = Date.now();
try {
  await b.until('window.vg&&vg.latest&&vg.latest.n>10', 40000); check(true, 'la carte virtuelle répond', await b.run("return document.querySelector('#board').textContent"));
  for (const [n, f] of Object.entries(scenarios)) if (!only || n === only) { console.log(n); await f(); }
  check(await b.run('return vg.latest.same'), 'C sur la carte = Python'); check(b.errors.length === 0, 'aucune erreur JavaScript', b.errors.slice(0, 2).join(' / '));
} catch (e) { check(false, 'essai interrompu', e.message); await shot('interrompu'); } finally { await b.close(); server?.kill(); }
console.log(`${failed ? `${failed} échec(s)` : 'tout est bon'} en ${((Date.now() - t0) / 1000).toFixed(0)} s`); process.exit(failed ? 1 : 0);
