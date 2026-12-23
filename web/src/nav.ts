import { $, h, ms } from './ui/dom';

/** The five stops of the guidance strip, in the order the data travels. */
export type Stop = 'monde' | 'liaison' | 'carte' | 'modele' | 'mesures';
export const STOPS: readonly { id: Stop; name: string; says: string }[] = [
  { id: 'monde', name: 'Monde', says: 'capture de l\'image' }, { id: 'liaison', name: 'Liaison', says: 'passerelle et câble USB' }, { id: 'carte', name: 'Carte', says: 'attente de la carte et réponse' },
  { id: 'modele', name: 'Modèle', says: 'inférence sur l\'ESP32' }, { id: 'mesures', name: 'Mesures', says: 'capteur → alerte, au total' },
];
export type Rect = [x: number, y: number, w: number, h: number];
export type BenchShot = 'trois-quarts' | 'pc' | 'puce';
export interface Place { main: 'world' | 'bench' | null; world: Rect | null; bench: Rect | null; panel: Rect; shot: BenchShot; pip: 'world' | 'bench' | null }

/**
 * Where the two 3D views and the panel stand at each stop. The view that is not the subject stays alive in
 * a small window, so the world and the board can always be seen together.
 */
export function place(stop: Stop, W: number, H: number, pipOn: boolean): Place {
  const shot: BenchShot = stop === 'liaison' ? 'pc' : stop === 'modele' ? 'puce' : 'trois-quarts';
  if (W < 900) {
    const strip = Math.min(190, H * 0.3), half = Math.round(H * (stop === 'carte' ? 0.52 : 0.34));
    if (stop === 'monde') return { main: 'world', world: [0, 0, W, H], bench: null, panel: [W, 0, W, H], shot, pip: null };
    if (stop === 'carte' || stop === 'liaison') return { main: 'bench', world: null, bench: [0, 0, W, half], panel: [0, half, W, H - half], shot, pip: null };
    return { main: null, world: [0, 0, W / 2 - 3, strip], bench: [W / 2 + 3, 0, W / 2 - 3, strip], panel: [0, strip, W, H - strip], shot, pip: null };
  }
  const pw = Math.round(Math.min(330, Math.max(230, W * 0.2))), ph = Math.round(pw * 0.66), m = 22;
  if (stop === 'monde') return { main: 'world', world: [0, 0, W, H], bench: pipOn ? [W - pw - m, H - ph - m, pw, ph] : null, panel: [W, 0, Math.round(W * 0.4), H], shot, pip: 'bench' };
  if (stop === 'carte' || stop === 'liaison') {
    const side = Math.round(stop === 'carte' ? Math.min(700, Math.max(440, W * 0.37)) : Math.min(1000, Math.max(540, W * 0.55))), left = W - side;
    return { main: 'bench', world: pipOn ? [stop === 'carte' ? left - pw - m : m, H - ph - m, pw, ph] : null, bench: [0, 0, left, H], panel: [left, 0, side, H], shot, pip: 'world' };
  }
  const col = Math.round(Math.min(420, Math.max(300, W * 0.25))), half = Math.round(H / 2);
  return { main: null, world: [0, 0, col, half - 3], bench: [0, half + 3, col, H - half - 3], panel: [col, 0, W - col, H], shot, pip: null };
}

/** The strip itself: raised ribs between the stops, one plate that slides to where you are. */
export class Path {
  private buttons = new Map<Stop, HTMLButtonElement>(); private times = new Map<Stop, HTMLElement>(); private here = h('span', { class: 'here', 'aria-hidden': 'true' }); private host = $('#path ol');
  constructor(private readonly go: (s: Stop) => void) {
    STOPS.forEach((st, i) => {
      const t = h('span', { class: 'ms' }, '–'), b = h('button', { 'data-stop': st.id, title: `${st.says} (touche ${i + 1})`, onclick: () => this.go(st.id) }, h('b', {}, st.name), t);
      this.buttons.set(st.id, b); this.times.set(st.id, t); this.host.append(h('li', {}, b)); if (i < STOPS.length - 1) this.host.append(h('li', { class: 'rail', 'aria-hidden': 'true' }));
    });
    this.host.prepend(this.here); new ResizeObserver(() => this.slide(false)).observe(this.host);
  }
  private slide(move: boolean): void { const b = this.host.querySelector<HTMLElement>('[aria-current]'); if (!b) return; this.here.classList.toggle('still', !move); this.here.style.width = `${b.offsetWidth}px`; this.here.style.transform = `translateX(${b.parentElement!.offsetLeft + b.offsetLeft}px)`; }
  show(stop: Stop): void { for (const [id, b] of this.buttons) if (id === stop) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); this.slide(true); this.buttons.get(stop)!.scrollIntoView({ block: 'nearest', inline: 'center' }); }
  time(stop: Stop, v: number | null): void { this.times.get(stop)!.textContent = ms(v); }
}
/** A link that follows the data to another stop. */
export const follow = (stop: Stop, text: string): HTMLElement => h('a', { class: 'follow', href: `#${stop}` }, text);
