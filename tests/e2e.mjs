// Essai complet dans un vrai navigateur : node tests/e2e.mjs [navigation|accessibilite|clics|boutons|parcours|cablage|code|sources|film|departs] [--captures dossier] [--url http://127.0.0.1:8321]
// Sans --url, l'essai lance son propre serveur sur un port libre et l'arrête à la fin.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, sleep } from './browser.mjs';

const args = process.argv.slice(2), opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const shots = opt('--captures', ''), only = args.find((a) => ['navigation', 'accessibilite', 'clics', 'boutons', 'parcours', 'cablage', 'code', 'sources', 'film', 'departs'].includes(a));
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
/** Vrai clic de souris au centre d'un élément (sélecteur ou expression). Échoue si autre chose est devant : c'est ce que ferait l'utilisateur. */
const press = async (q) => {
  const el = /^(\[|document)/.test(q) ? q : `document.querySelector(${JSON.stringify(q)})`;
  const [x, y, free, over] = await b.run(`const e=${el};if(!e)throw new Error('absent : '+${JSON.stringify(q)});e.scrollIntoView({block:'nearest',inline:'nearest'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,t=document.elementFromPoint(x,y);return [x,y,!!t&&e.contains(t),t?t.tagName+'#'+t.id+'.'+t.className:'rien']`);
  if (!free) throw new Error(`${q} est caché par ${over}`); await b.click(x, y);
};
const text = (host, t) => `[...document.querySelectorAll('${host} button')].find(x=>x.textContent.includes(${JSON.stringify(t)}))`;
const go = async (stop) => { await press(`#path [data-stop=${stop}]`); await b.until(`vg.stop==='${stop}'`); await sleep(900); };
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
    await press('#decision .why'); check(await b.until("vg.stop==='modele'"), '« Pourquoi ? » ouvre le réseau'); await sleep(900); const n = await b.run('return vg.latest.n'); await sleep(700);
    check(await b.run(`return vg.latest.n>${n}+5`), 'la carte continue de répondre'); check(await b.run("return document.querySelectorAll('.maps canvas').length>50"), 'les couches du réseau sont affichées'); await press('#world .enter'); check(await b.until("vg.stop==='monde'"), 'la petite fenêtre ramène au monde');
  },
  /** Chaque commande visible des cinq sections reçoit-elle bien le clic de la souris ? L'effet est bloqué : seul compte le trajet du clic. */
  async clics() {
    await b.run("vg.clics=[];addEventListener('mousedown',e=>{if(e.target.closest('select'))e.preventDefault()},true);vg.stopClic=e=>{vg.clics.push(e.target);e.preventDefault();e.stopImmediatePropagation()}");
    const LIST = "[...document.querySelectorAll('header :is(button,a),#path button,#unfold,.pane:not([hidden]) :is(button,a,select,summary,input),.panel:not([hidden]) :is(button,a,select,summary,input)')].filter(e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&!e.disabled&&!e.closest('.cm-editor')&&(!e.closest('.pane.small')||e.matches('.enter,.shrink')))";
    for (const [w, hh] of [[1600, 900], [650, 860]]) {
      await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: hh, deviceScaleFactor: 1, mobile: false }); await sleep(900);
      for (const s of ['monde', 'liaison', 'carte', 'modele', 'mesures']) {
        await go(s); await b.run("addEventListener('click',vg.stopClic,true)"); const n = await b.run(`return ${LIST}.length`), bad = [];
        for (let i = 0; i < n; i++) {
          const q = await b.run(`const e=${LIST}[${i}];if(!e)return null;e.scrollIntoView({block:'center',inline:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));vg.clics.length=0;vg.cible=e;const r=(e.getClientRects()[0]);return [r.x+r.width/2,r.y+r.height/2,(e.textContent.trim()||e.getAttribute('aria-label')||e.title||e.id||e.tagName).slice(0,28)]`); if (!q) continue;
          await b.click(q[0], q[1]); const got = await b.run("const e=vg.cible,t=vg.clics[0];return !!t&&(e.contains(t)||t.contains(e)&&t.tagName==='LABEL')?'':t?'reçu par '+t.tagName+'#'+t.id+'.'+t.className:'aucun clic'"); if (got) bad.push(`${q[2]} : ${got}`);
        }
        await b.run("removeEventListener('click',vg.stopClic,true)"); check(n > 8 && !bad.length, `« ${s} » en ${w}×${hh} : chaque commande reçoit le clic`, bad.join(' ; ') || `${n} commandes`);
      }
    }
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(600);
  },
  /** Les vues 3D captent la souris pour tourner : elles ne doivent pas voler le clic des boutons posés dessus. */
  async boutons() {
    await go('monde'); check(await b.run("return vg.world.mode==='suivre'&&vg.world.controls.enabled"), 'vue « Suivre » : la souris fait tourner la caméra');
    const works = async (q, name, effect) => { await press(q); check(await b.until(effect, 2500).catch(() => false), name); await sleep(700); };
    for (const [t, m] of [['Plan', 'plan'], ['Suivre', 'suivre'], ['Caméra', 'poitrine'], ['Suivre', 'suivre']]) await works(text('#cams', t), `« ${t} »`, `vg.world.mode==='${m}'`);
    await works(text('#sources', 'Webcam'), '« Webcam »', "document.querySelector('#stage').dataset.source==='media'"); await works(text('#sources', 'Monde 3D'), '« Monde 3D »', "document.querySelector('#stage').dataset.source==='monde'");
    await works('#decision .why', '« Pourquoi ? »', "vg.stop==='modele'"); await works('#world .enter', 'petite fenêtre du monde', "vg.stop==='monde'");
    await works('#eye a', '« Voir la trame »', "vg.stop==='liaison'"); await go('monde');
    await works('#bench .shrink', 'réduire la petite fenêtre', "document.querySelector('#bench').hidden"); await works('#unfold', 'la rouvrir', "!document.querySelector('#bench').hidden"); await works('#bench .enter', 'petite fenêtre de la carte', "vg.stop==='carte'");
    await works(text('#tools', 'Tout débrancher'), '« Tout débrancher »', 'vg.store.data.wires.length===0'); await works("[...document.querySelectorAll('#tools button')].find(x=>x.title.startsWith('Annuler'))", 'annuler', 'vg.store.data.wires.length>0');
    for (const v of ['Dessus', 'Puce', 'Établi']) { await b.run('vg.eye=vg.bench.camera.position.clone()'); await works(text('#benchviews', v), `« ${v} »`, 'vg.bench.camera.position.distanceTo(vg.eye)>3'); }
    const tool = (t) => `[...document.querySelectorAll('#tools button')].find(x=>x.title.startsWith('${t}'))`, parts = await b.run('return vg.store.data.parts.length');
    await works(tool('Rétablir'), 'rétablir', 'vg.store.data.wires.length===0'); await works(text('#tools', 'Câblage de référence'), '« Câblage de référence »', 'vg.store.data.wires.length>0');
    await b.run("vg.bench.select({kind:'part',id:'led_v'})"); await b.run("vg.avant=JSON.stringify(vg.store.part('led_v'))"); await works(tool('Tourner'), 'tourner une pièce', "JSON.stringify(vg.store.part('led_v'))!==vg.avant");
    await works(tool('Supprimer'), 'supprimer une pièce', `vg.store.data.parts.length===${parts - 1}`); await b.run("vg.bench.select({kind:'wire',id:vg.store.data.wires[0].id})"); await works('#tools .swatches button:nth-child(3)', 'recolorer un câble', "vg.store.data.wires[0].color===vg.store.data.wires.find(w=>w.id===vg.bench.selection.id).color&&document.querySelector('#tools .swatches').checkVisibility()");
    await works(text('#tools', 'Câblage de référence'), 'retour au câblage de référence', `vg.store.data.parts.length===${parts}`);
    const open = await b.run("return document.querySelector('#checklist details').open"); await works('#checklist summary', 'liste du câblage', `document.querySelector('#checklist details')?.open===${!open}`);
    await press(text('#benchviews', 'Dessus')); await sleep(1500); const c = await b.run("return vg.bench.camera.position.toArray()"); await b.drag(EMPTY, [620, 760]); await sleep(400); check(await b.run(`return Math.hypot(...vg.bench.camera.position.toArray().map((v,i)=>v-${JSON.stringify(c)}[i]))>0.5`), 'glisser dans le vide fait toujours tourner la vue');
    await works('.code [role=tab]:nth-child(2)', 'onglet du programme', "document.querySelector('.code [role=tab]:nth-child(2)').getAttribute('aria-selected')==='true'"); await works(text('.console-box', 'Effacer'), 'effacer le moniteur série', "document.querySelector('.console-box').textContent.length<400");
    await works('#power', 'couper la carte', "document.querySelector('#board').dataset.state!=='on'"); await works('#power', 'la rallumer', "document.querySelector('#board').dataset.state==='on'"); await b.until('vg.latest&&vg.latest.n>5'); await works('#reset', 'redémarrer la carte', 'vg.latest&&vg.latest.n<40');
    await works('#sound', 'son du buzzer', "document.querySelector('#sound').getAttribute('aria-pressed')==='true'"); await works('#sound', 'son coupé', "document.querySelector('#sound').getAttribute('aria-pressed')==='false'");
    await go('liaison'); const baud = (v) => `[...document.querySelectorAll('.panel:not([hidden]) button')].find(x=>x.textContent.replace(/\\D/g,'')==='${v}')`; await works(baud(921600), 'vitesse 921 600 bauds', `${baud(921600)}.getAttribute('aria-pressed')==='true'`); await works(baud(115200), 'vitesse 115 200 bauds', `${baud(115200)}.getAttribute('aria-pressed')==='true'`);
    await b.until('vg.latest&&vg.latest.n>5'); const seen = await b.run('return vg.latest.n'); check(await b.until(`vg.latest.n>${seen}+10`), 'les images passent toujours après le changement de vitesse');
    await works(text('.panel:not([hidden])', 'Figer'), "figer l'échange", `!!(${text('.panel:not([hidden])', 'Reprendre')})`); await works(text('.panel:not([hidden])', 'Reprendre'), 'reprendre', `!!(${text('.panel:not([hidden])', 'Figer')})`);
    await go('mesures'); await works(text('.panel:not([hidden])', 'Remettre à zéro'), 'remettre les mesures à zéro', 'true'); await works('.panel:not([hidden]) details summary', 'voir les valeurs', "document.querySelector('.panel:not([hidden]) details').open"); await works('.panel:not([hidden]) td a', 'lien du tableau vers sa section', "vg.stop!=='mesures'");
    await go('monde'); await works('#demo', 'lancer la démonstration', 'vg.mission.running'); await works('#demo', "l'arrêter", '!vg.mission.running');
  },
  async cablage() {
    await go('carte'); await b.run("document.querySelector('#checklist details').open=true"); await press(text('#tools', 'Câblage')); await press(text('#benchviews', 'Dessus')); await sleep(1400);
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
    const edit = (from, to) => b.run(`const v=document.querySelector('.cm-content').cmTile?.view??document.querySelector('.cm-content').cmView.view,d=v.state.doc.toString(),i=d.indexOf(${JSON.stringify(from)});if(i<0)throw new Error('texte absent');v.dispatch({changes:{from:i,to:i+${from.length},insert:${JSON.stringify(to)}}})`).then(() => press('.code .primary'));
    await edit('constexpr uint8_t PIN_BUZZER = 25;', 'constexpr uint8_t PIN_BUZZER = 25'); check(await b.until("document.querySelector('.code .bad')?.textContent.includes('erreur')", 40000), 'erreur de syntaxe signalée'); check(await b.run("return document.querySelectorAll('.cm-lint-marker-error').length>0"), "l'erreur est marquée dans l'éditeur"); await shot('erreur-compilation');
    await edit('constexpr uint8_t PIN_BUZZER = 25', 'constexpr uint8_t PIN_BUZZER = 32;'); check(await b.until("document.querySelector('.code .good')?.textContent.includes('Téléversé')", 40000), 'programme modifié téléversé');
    await b.until('vg.latest&&vg.latest.n>5', 20000); await b.run("document.querySelector('#fault').value='cover';document.querySelector('#fault').onchange()"); await b.until('vg.latest.decision===4'); await sleep(1500);
    check(await b.run("const t=performance.now();while(performance.now()-t<1600){if(vg.io.buzzer.buz.volume>0.1)return false;await new Promise(r=>setTimeout(r,20))}return true"), 'buzzer muet : le code pilote GPIO 32 mais le câble est sur 25');
    await b.run("document.querySelector('#fault').value='none';document.querySelector('#fault').onchange()"); await press(text('.code', 'original')); await sleep(500);
    check(await b.until("document.querySelector('.code .good')?.textContent.includes('Téléversé')&&document.querySelector('.cm-content').textContent.length>0", 40000), 'programme original rétabli');
  },
  async sources() {
    // une vidéo filmée dans le monde 3D, à la place de la caméra de poitrine, puis relue comme un fichier de l'utilisateur
    await go('monde'); await press('#bench .shrink'); await press(text('#cams', 'Caméra')); await sleep(600);
    // Chrome livre parfois un premier enregistrement vide (codeur pas encore prêt) : on recommence jusqu'à avoir des images
    const clip = Buffer.from(await b.run("const flux=document.querySelector('canvas').captureStream(30);let blob;for(let essai=0;essai<4;essai++){const r=new MediaRecorder(flux,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:4e6}),c=[];r.ondataavailable=e=>c.push(e.data);const fin=new Promise(k=>r.onstop=k);r.start();await new Promise(k=>setTimeout(k,2000));r.stop();await fin;blob=new Blob(c);if(blob.size>20000)break}const u=new Uint8Array(await blob.arrayBuffer());let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s)"), 'base64');
    const dir = mkdtempSync(join(tmpdir(), 'vg_clip_')), file = join(dir, 'couloir.webm'), broken = join(dir, 'abimee.mp4'); writeFileSync(file, clip); writeFileSync(broken, 'ceci n\'est pas une vidéo');
    const PLAYS = "document.querySelector('#media video').videoWidth>0&&!document.querySelector('#media video').paused"; await press(text('#cams', 'Suivre')); await sleep(500);
    await press(text('#sources', 'Vidéo')); check(await b.until(PLAYS, 15000), '« Vidéo » lance le film de démonstration'); check(await b.until("vg.latest&&vg.latest.truth!==null&&vg.media.track&&document.querySelectorAll('#real .jumps button').length===6"), 'six situations, avec la distance et la bonne réponse enregistrées');
    await press(text('#real', 'Porte fermée')); check(await b.until("vg.media.video.currentTime>22&&vg.media.video.currentTime<27"), 'aller directement à la porte'); await shot('film');
    await b.choose(broken); await press(text('#real', 'Ouvrir ma vidéo')); check(await b.until("document.querySelector('#media p').textContent.includes('ne sait pas lire')"), 'fichier illisible : la page dit pourquoi'); await sleep(400); check(await b.run("return vg.latest===null&&document.querySelector('#decision').textContent.includes(\"Pas d'image\")"), "sans image, la dernière réponse n'est pas gardée à l'écran");
    await b.choose(file); await press(text('#real', 'Ouvrir une autre vidéo'));
    check(await b.until(PLAYS, 15000), 'vidéo de l\'utilisateur ouverte et lue', `${(clip.length / 1024).toFixed(0)} Ko`); await b.until('vg.latest&&vg.latest.truth===null', 15000); await sleep(1500);
    check(await b.run('return vg.latest.same&&vg.latest.decision===0'), 'le couloir filmé est reconnu : voie libre', await b.run('return (vg.latest.confidence*100).toFixed(0)+" %"')); await shot('video');
    await press(text('#real', 'Pause')); await sleep(400); const n = await b.run('return vg.latest.n'); await sleep(700); check(await b.run(`return document.querySelector('#media video').paused&&vg.latest.n>${n}+5`), 'vidéo en pause : l\'image arrêtée reste analysée'); rmSync(dir, { recursive: true, force: true });
    await b.run('vg.gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)');
    for (const [nom, mots] of [['NotAllowedError', 'bloque la webcam'], ['NotFoundError', 'Aucune webcam'], ['NotReadableError', 'ne répond pas']]) { await b.run(`navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('essai','${nom}')}`); await press(text('#sources', 'Webcam')); check(await b.until(`document.querySelector('#media p').textContent.includes('${mots}')&&!!(${text('#real', 'Réessayer')})`), `webcam impossible (${nom}) : la page dit pourquoi`); if (nom === 'NotAllowedError') await shot('webcam-refusee'); await press(text('#sources', 'Monde 3D')); }
    await b.run("navigator.mediaDevices.getUserMedia=async(c)=>{await new Promise(r=>setTimeout(r,700));return vg.flux=await vg.gum(c)}"); await press(text('#sources', 'Webcam')); await press(text('#sources', 'Monde 3D')); await b.until('vg.flux'); await sleep(300); check(await b.run("return vg.flux.getTracks().every(t=>t.readyState==='ended')"), 'webcam quittée avant son ouverture : elle ne reste pas allumée'); await b.run('navigator.mediaDevices.getUserMedia=vg.gum');
    await press('#unfold'); await press(text('#sources', 'Webcam')); check(await b.until("document.querySelector('#media video').videoWidth>0", 15000), 'webcam ouverte');
    await b.run('vg.mark=vg.latest?.n??0'); check(await b.until('vg.latest&&vg.latest.truth===null&&vg.latest.n>5', 15000), 'les images de la webcam passent par la carte'); await shot('webcam');
    await press(text('#sources', 'Monde 3D')); check(await b.until('vg.latest.truth!==null'), 'retour au monde 3D');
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
  /** Le film de démonstration en entier, dans la vraie page : chaque situation doit être annoncée, et la justesse rester au-dessus de l'objectif. */
  async film() {
    await go('monde'); await press(text('#sources', 'Vidéo')); await b.until('vg.media.track&&vg.latest&&vg.latest.truth!==null', 15000);
    await b.run('const v=vg.media.video;v.pause();v.loop=false;v.currentTime=0'); await sleep(600); await b.run("vg.link.send({t:'metrics.reset'})"); await sleep(200);
    await b.run('vg.vus=[];let n=-1;vg.releve=setInterval(()=>{const t=vg.latest;if(t&&t.seq!==n){n=t.seq;vg.vus.push([vg.media.video.currentTime,t.truth,t.alt,t.ambiguous,t.raw,t.decision,t.total,t.same])}},8);vg.media.video.play()');
    await sleep(70000); await b.until('vg.media.video.ended', 30000); const [rows, chapters] = await b.run('clearInterval(vg.releve);vg.media.video.loop=true;return [vg.vus,vg.media.track.chapters]');
    [3, 3, 2, 1, 1, 4].forEach((c, i) => { const part = rows.filter((r) => r[0] >= chapters[i].t && r[0] < (chapters[i + 1]?.t ?? 1e9)), seen = part.find((r) => r[1] === c), told = part.find((r) => seen && r[0] >= seen[0] && r[5] === c); check(told && told[0] - seen[0] < 1.5, chapters[i].title, told ? `annoncé ${Math.round((told[0] - seen[0]) * 1000)} ms après être apparu` : 'jamais annoncé'); });
    const right = (k) => (100 * rows.filter((r) => r[k] === r[1] || (r[3] && r[k] === r[2])).length) / rows.length, strict = (100 * rows.filter((r) => r[5] === r[1]).length) / rows.length, slow = rows.map((r) => r[6]).sort((x, y) => x - y)[Math.floor(rows.length * 0.95)];
    check(right(5) >= 85, 'justesse après vote sur tout le film', `${right(5).toFixed(1)} %, ${strict.toFixed(1)} % sans tolérance, ${right(4).toFixed(1)} % avant vote, ${rows.length} images`); check(slow < 300, 'capteur → alerte', `${slow.toFixed(0)} ms pour 95 % des images`); check(rows.every((r) => r[7]), 'C sur la carte = Python sur chaque image');
  },
  async parcours() {
    await b.run("vg.link.send({t:'metrics.reset'})"); await press('#demo'); let done = 0;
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
