// Chrome sans fenêtre pour le tournage : souris visible, enregistrement de l'onglet à 60 images par seconde.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BIN = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find(existsSync);
const ease = (t) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2);

/** width et height sont en points CSS ; l'image enregistrée fait width*scale par height*scale. */
export async function open(url, { width = 1280, height = 720, scale = 1.5 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vg_tour_'));
  const start = (w, h) => spawn(BIN, ['--headless=new', '--use-angle=d3d11', '--force_high_performance_gpu', '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--auto-accept-this-tab-capture',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--hide-scrollbars', '--remote-debugging-port=0', `--force-device-scale-factor=${scale}`, `--user-data-dir=${dir}`, `--window-size=${w},${h}`, 'about:blank'], { stdio: 'ignore' });
  const proc = start(width, height), pf = join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(pf); i++) await sleep(100);
  await sleep(150);
  const port = readFileSync(pf, 'utf8').split('\n')[0], page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0, pos = [width * 0.6, height * 0.62]; const wait = new Map(), errors = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { const [ok, no] = wait.get(m.id); wait.delete(m.id); if (m.error) no(new Error(m.error.message)); else ok(m.result); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); };
  const send = (method, params = {}) => new Promise((ok, no) => { wait.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (code, gesture = false) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true, userGesture: gesture }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  await send('Runtime.enable'); await send('Page.enable');
  // la fenêtre a un cadre, même sans affichage : on l'agrandit jusqu'à ce que la page ait la taille voulue
  const { windowId } = await send('Browser.getWindowForTarget');
  const fit = async () => { for (let i = 0; i < 6; i++) { const [w, h] = await run('return [innerWidth, innerHeight]'); if (w === width && h === height) return; const { bounds } = await send('Browser.getWindowForTarget'); await send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + width - w, height: bounds.height + height - h } }); await sleep(250); } throw new Error('taille de page impossible'); };
  await fit();
  await send('Page.navigate', { url });
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const marks = []; let t0 = 0;
  const r = {
    errors, run, send, mouse, marks,
    until: async (code, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await run(`return (${code})`).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`délai dépassé : ${code}`); await sleep(80); } },
    /** Une vraie souris, dessinée dans la page : elle suit les événements reçus, avec un léger lissage. */
    cursor: () => run(`if (window.__cur) return; const d = window.__cur = document.createElement('div'); d.style.cssText = 'position:fixed;left:0;top:0;width:30px;height:30px;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 2px 4px rgba(0,0,0,.35))';
      d.innerHTML = '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M4 2.5 L4 19.5 L8.6 15.4 L11.5 21.8 L14.4 20.5 L11.6 14.3 L17.8 13.9 Z" fill="#fff" stroke="#0b0c12" stroke-width="1.4" stroke-linejoin="round"/></svg>';
      let x = ${pos[0]}, y = ${pos[1]}, gx = x, gy = y, s = 1, gs = 1; addEventListener('pointermove', (e) => { gx = e.clientX; gy = e.clientY; }, true); addEventListener('pointerdown', () => { gs = 0.8; }, true); addEventListener('pointerup', () => { gs = 1; }, true);
      let last = performance.now(); const f = (n) => { const k = 1 - Math.exp(-(n - last) / 22); last = n; x += (gx - x) * k; y += (gy - y) * k; s += (gs - s) * k; d.style.transform = 'translate(' + (x - 5) + 'px,' + (y - 3) + 'px) scale(' + s + ')'; requestAnimationFrame(f); }; requestAnimationFrame(f); document.documentElement.append(d);`),
    at: async (sel) => { const p = Array.isArray(sel) ? sel : await run(`const e = typeof ${JSON.stringify(sel)} === 'string' && ${JSON.stringify(sel)}.startsWith('texte:') ? ((l, x) => l.find((b) => b.textContent.trim().startsWith(x)) ?? l.find((b) => b.textContent.includes(x)))([...document.querySelectorAll('button,a,label,summary')].filter((b) => b.offsetParent), ${JSON.stringify(sel)}.slice(6)) : document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2];`); if (!p) throw new Error(`introuvable : ${sel}`); return p; },
    move: async (sel, sec = 0.8, buttons = 0) => { const a = pos, b = await r.at(sel), s = Date.now(); for (;;) { const q = Math.min(1, (Date.now() - s) / (sec * 1000)), k = ease(q); pos = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; await mouse('mouseMoved', ...pos, { buttons }); if (q >= 1) break; await sleep(6); } },
    click: async (sel, sec = 0.8) => { await r.move(sel, sec); await sleep(130); r.mark('clic'); await mouse('mousePressed', ...pos); await sleep(70); await mouse('mouseReleased', ...pos); },
    drag: async (a, b, sec = 1.2, before = 0.7) => { await r.move(a, before); await sleep(120); r.mark('prise'); await mouse('mousePressed', ...pos); await sleep(60); await r.move(b, sec, 1); await sleep(100); await mouse('mouseReleased', ...pos); r.mark('pose'); },
    mark: (label) => marks.push([label, +((Date.now() - t0) / 1000).toFixed(2)]),
    /** Lance l'enregistrement de l'onglet ; renvoie la taille réelle de l'image. */
    rec: async () => {
      // Surtout pas --use-fake-ui-for-media-stream : cette option enregistre l'écran du PC, pas l'onglet. On vérifie quand même.
      const kind = await run(`window.__s ??= await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 }, width: ${width * scale}, height: ${height * scale} }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' }); return window.__s.getVideoTracks()[0].getSettings().displaySurface;`, true);
      if (kind !== 'browser') { await run('window.__s.getTracks().forEach((t) => t.stop())'); throw new Error(`source refusée : ${kind}, ce n'est pas l'onglet`); }
      await sleep(300); await fit(); await sleep(500);       // la barre « partage de l'onglet » a pris de la hauteur
      const size = await run(`const c = window.__c = [], m = window.__m = new MediaRecorder(window.__s, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 80e6 }); m.ondataavailable = (e) => c.push(e.data); await new Promise((k) => { m.onstart = k; m.start(500); }); const q = window.__s.getVideoTracks()[0].getSettings(); return [q.width, q.height];`, true);
      t0 = Date.now(); marks.length = 0; return size;
    },
    save: async (file) => {
      const n = await run(`const m = window.__m; await new Promise((k) => { m.onstop = k; m.stop(); }); window.__b = new Uint8Array(await new Blob(window.__c).arrayBuffer()); return window.__b.length;`), parts = [];
      for (let i = 0; i < n; i += 6e6) parts.push(Buffer.from(await run(`let s = ''; const u = window.__b.subarray(${i}, ${i + 6e6}); for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s)`), 'base64'));
      mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, Buffer.concat(parts)); writeFileSync(file.replace(/\.\w+$/, '.json'), JSON.stringify(marks)); return n;
    },
    shot: async (file) => { const s = await send('Page.captureScreenshot', { format: 'png' }); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, Buffer.from(s.data, 'base64')); },
    close: async () => { const gone = new Promise((k) => proc.once('exit', k)); await send('Browser.close').catch(() => proc.kill()); await Promise.race([gone, sleep(4000)]); await sleep(250); try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* dossier temporaire encore tenu par Chrome */ } },
  };
  return r;
}
