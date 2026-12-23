// Pilote minimal de Chrome (protocole DevTools), sans dépendance : Node 22 ou plus.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function open(url, { width = 1600, height = 900 } = {}) {
  const bin = CANDIDATES.find(existsSync); if (!bin) throw new Error('Chrome ou Edge introuvable');
  const dir = mkdtempSync(join(tmpdir(), 'vg_e2e_'));
  const proc = spawn(bin, ['--headless=new', '--use-angle=d3d11', '--force_high_performance_gpu', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--remote-debugging-port=0', `--user-data-dir=${dir}`, `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  const portFile = join(dir, 'DevToolsActivePort'); for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  await sleep(100); const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0, chosen = null; const wait = new Map(), errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const [ok, no] = wait.get(m.id); wait.delete(m.id); if (m.error) no(new Error(m.error.message)); else ok(m.result); }
    else if (m.method === 'Page.fileChooserOpened') void send('DOM.setFileInputFiles', { files: [chosen], backendNodeId: m.params.backendNodeId });
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((ok, no) => { wait.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  const run = async (code) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  return {
    errors, run, send, mouse,
    until: async (code, ms = 15000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await run(`return (${code})`).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`délai dépassé : ${code}`); await sleep(step); } },
    click: async (x, y) => { await mouse('mouseMoved', x, y, { buttons: 0 }); await mouse('mousePressed', x, y); await sleep(30); await mouse('mouseReleased', x, y); },
    drag: async (a, b, steps = 8) => { await mouse('mouseMoved', ...a, { buttons: 0 }); await sleep(40); await mouse('mousePressed', ...a); for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps); await sleep(16); } await mouse('mouseReleased', ...b); },
    /** Le prochain sélecteur de fichier ouvert par la page recevra ce fichier. */
    choose: async (file) => { chosen = file; await send('Page.setInterceptFileChooserDialog', { enabled: true }); },
    shot: async (file) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(file, Buffer.from(r.data, 'base64')); },
    close: async () => { const gone = new Promise((r) => proc.once('exit', r)); await send('Browser.close').catch(() => proc.kill()); await Promise.race([gone, sleep(4000)]); await sleep(300); try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Chrome tient encore un fichier : dossier temporaire sans importance */ } },
  };
}
