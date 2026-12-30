type Attrs = Record<string, string | number | boolean | EventListener | undefined>;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Node | string | null | undefined)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); set(e, attrs); e.append(...kids.filter((k): k is Node | string => k != null)); return e;
}
export function s(tag: string, attrs: Attrs = {}, ...kids: (Node | string)[]): SVGElement { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); set(e, attrs); e.append(...kids); return e; }
function set(e: Element, attrs: Attrs): void { for (const [k, v] of Object.entries(attrs)) { if (v === undefined || v === false) continue; if (typeof v === 'function') e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : String(v)); } }
/** A 3D view captures the pointer to rotate, which steals the click from the buttons lying on it. To call before OrbitControls is created. */
export function keepClicks(pane: HTMLElement): void { pane.addEventListener('pointerdown', (e) => { if ((e.target as Element).closest('button, a, input, select, label, summary')) e.stopImmediatePropagation(); }); }
export const $ = <T extends HTMLElement = HTMLElement>(q: string): T => document.querySelector<T>(q)!;
export const nb = (v: number, d = 0): string => v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const ms = (v: number | null | undefined): string => (v == null ? '–' : `${nb(v, v < 10 ? 1 : 0)} ms`);

export const CLASS_CSS = ['var(--libre)', 'var(--escalier)', 'var(--mur)', 'var(--personne)', 'var(--autre)'];
/** Text colour that stays readable on each class colour. */
export const CLASS_TEXT = ['#fff', '#fff', 'var(--encre)', '#fff', '#fff'];
export const CLASS_HEX = [0x0e7a43, 0xcf2a1b, 0xf08a00, 0xb4480a, 0x4c505c];
export const SHORT = ['Libre', 'Escalier', 'Mur/Porte', 'Personne', 'AUTRE'];

/** Interface icons: one stroke width, round ends. */
const ICONS: Record<string, string> = {
  play: 'M8 5.5v13l10-6.5z', stop: 'M7 7h10v10H7z', pause: 'M8.5 6.500v11M15.500 6.500v11', power: 'M12 4v8M7.2 7.2a7 7 0 1 0 9.6 0', reset: 'M19 12a7 7 0 1 1-2.3-5.2M19 4v4h-4',
  sound: 'M5 10v4h3l4 3.5v-11L8 10zM15.5 9.2a4 4 0 0 1 0 5.6M18 6.8a7.4 7.4 0 0 1 0 10.4', mute: 'M5 10v4h3l4 3.5v-11L8 10zM16 10l4 4M20 10l-4 4',
  undo: 'M9 7L5 11l4 4M5 11h9a5 5 0 0 1 0 10h-3', redo: 'M15 7l4 4-4 4M19 11h-9a5 5 0 0 0 0 10h3', turn: 'M5 12a7 7 0 0 1 12-4.9L19 9M19 4v5h-5', bin: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12', next: 'M5 12h13M13 6.5l5.5 5.5-5.5 5.5', shrink: 'M6 12h12', open: 'M8 16l8-8M9.5 8H16v6.5', check: 'M5 12.5l4.5 4.5L19 7.5', cross: 'M7 7l10 10M17 7L7 17', walk: 'M12 4v16M7 9l5-5 5 5',
};
export function icon(name: keyof typeof ICONS | string): SVGElement { return s('svg', { class: 'ico', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: ICONS[name] })); }

/** The five classes as wayfinding signs: way ahead, stairs, door in a wall, person, covered eye. */
const SIGNS = [
  'M20 4L32 18h-7.5v18h-9V18H8z',
  'M5 36v-7.5h8V21h8v-7.5h8V6h6.5v30z',
  'M4 6h32v30h-6.5V12.5h-19V36H4zM14.5 16.5h11V36h-11zM21.4 25.2v3.6h2.2v-3.6z',
  'M20 4a4.6 4.6 0 1 1 0 9.2A4.6 4.6 0 0 1 20 4zM13.5 15h13a4 4 0 0 1 4 4v8.5h-4.2V37H21.6v-8h-3.2v8h-4.7v-9.500H9.500V19a4 4 0 0 1 4-4z',
  'M20 9c7.500 0 13.500 4.500 17 11-1.500 2.800-3.500 5.200-5.900 7.100L27 23a7.500 7.500 0 0 0-10-10l-2.700-2.700C16.100 9.500 18 9 20 9zM8.900 12.900L13 17a7.500 7.500 0 0 0 10 10l2.700 2.700C23.900 30.500 22 31 20 31 12.500 31 6.500 26.500 3 20c1.500-2.800 3.500-5.200 5.900-7.100zM6.500 4L36 33.500 33.500 36 4 6.500z',
];
export function sign(c: number, cls = 'sign'): SVGElement { return s('svg', { class: cls, viewBox: '0 0 40 40', 'aria-hidden': 'true' }, s('path', { d: SIGNS[c], 'fill-rule': 'evenodd' })); }

/** Shared hover label for charts. */
const tip = h('div', { class: 'tip', role: 'tooltip' }); tip.hidden = true;
export function hint(e: Element, text: () => string): void {
  e.addEventListener('pointermove', (ev) => { const p = ev as PointerEvent; if (!tip.isConnected) document.body.append(tip); tip.textContent = text(); tip.hidden = false; const w = tip.offsetWidth, y = p.clientY - tip.offsetHeight - 14; tip.style.left = `${Math.min(innerWidth - w - 8, Math.max(8, p.clientX - w / 2))}px`; tip.style.top = `${y < 6 ? p.clientY + 20 : y}px`; });
  e.addEventListener('pointerleave', () => { tip.hidden = true; });
}
/** Colour ramps for small images: plain grey for what the camera sees, ink to yellow to white for what a layer keeps. */
type Ramp = (v: number) => [number, number, number];
export const GRAY: Ramp = (v) => [v * 255, v * 255, v * 255];
export const HEAT: Ramp = (v) => (v < 0.7 ? [24 + (255 - 24) * (v / 0.7), 26 + (196 - 26) * (v / 0.7), 36 * (1 - v / 0.7)] : [255, 196 + 59 * ((v - 0.7) / 0.3), 235 * ((v - 0.7) / 0.3)]);
/** Sharp pixels. `max` is the value drawn brightest. */
export function gray(cv: HTMLCanvasElement, px: ArrayLike<number>, w: number, hgt: number, max: number, ramp: Ramp = GRAY): void {
  if (cv.width !== w || cv.height !== hgt) { cv.width = w; cv.height = hgt; }
  const g = cv.getContext('2d')!, im = g.createImageData(w, hgt); for (let i = 0; i < w * hgt; i++) { const [r, v, b] = ramp(Math.min(1, px[i] / max)); im.data[i * 4] = r; im.data[i * 4 + 1] = v; im.data[i * 4 + 2] = b; im.data[i * 4 + 3] = 255; } g.putImageData(im, 0, 0);
}
