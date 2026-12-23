import { bytes, Msg, Telemetry } from '../io/link';
import { follow } from '../nav';
import { CLASS_CSS, CLASS_TEXT, SHORT, h, hint, ms, nb, s, sign } from './dom';

const BAUDS = [9600, 57600, 115200, 230400, 460800, 921600];
export const wire = (n: number, baud: number): number => (n * 10_000) / baud;
const hex = (v: number): string => v.toString(16).toUpperCase().padStart(2, '0');

/** What travels on the cable: last exchange on a time axis, the 259 bytes, the reply, the baud rate. */
export class LinkPanel {
  readonly root: HTMLElement;
  private cells: HTMLElement[] = []; private xor = h('b', {}, '··'); private px: Uint8Array = new Uint8Array(256); private frozen = false; private last = 0;
  private chart = s('svg', { class: 'exchange', role: 'img' }) as SVGSVGElement; private reply = h('dl', { class: 'facts' }); private raw = h('code', { class: 'raw' }, 'En attente de la première trame'); private title = h('h2', {}, '259 octets partent');
  private baud = 115200; private bauds: HTMLButtonElement[]; private cost = h('p', { class: 'muted' }); private seq = h('span', { class: 'muted num' }); private said = h('div', { class: 'said' }); private latest: Telemetry | null = null;

  constructor(send: (m: Msg) => void) {
    const grid = h('div', { class: 'bytes', role: 'img', 'aria-label': '256 octets de pixels, affichés comme une image 16 par 16' });
    for (let i = 0; i < 256; i++) { const c = h('i', {}, '00'); hint(c, () => `Octet ${i + 2} : ligne ${Math.floor(i / 16) + 1}, colonne ${(i % 16) + 1}, valeur ${this.px[i]} sur 127`); this.cells.push(c); grid.append(c); }
    this.bauds = BAUDS.map((b) => h('button', { onclick: () => send({ t: 'baud', value: b }) }, nb(b)));
    const freeze = h('button', { 'aria-pressed': 'false', onclick: () => { this.frozen = !this.frozen; freeze.setAttribute('aria-pressed', String(this.frozen)); freeze.textContent = this.frozen ? 'Reprendre' : 'Figer cet échange'; } }, 'Figer cet échange');
    this.root = h('section', { class: 'panel link', 'aria-label': 'Liaison entre le PC et la carte' },
      h('div', { class: 'head' }, this.title, follow('carte', 'Carte')),
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Le dernier aller-retour'), freeze), this.chart as unknown as HTMLElement,
      h('div', { class: 'baud' }, h('h3', { id: 'baud-label' }, 'Débit du câble, en bauds'), h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'baud-label' }, ...this.bauds), this.cost),
      h('div', { class: 'cols' },
        h('div', {}, h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Du PC à la carte'), this.seq), h('div', { class: 'packet' }, h('div', { class: 'frame' }, h('b', {}, 'AA'), h('b', {}, '55'), h('span', {}, 'début de trame')), grid, h('div', { class: 'frame' }, this.xor, h('span', {}, 'contrôle : XOR des 256 pixels')))),
        h('div', {}, h('h3', {}, 'De la carte au PC'), this.said, this.raw, this.reply)));
    this.setBaud(115200); new ResizeObserver(() => { if (this.latest) this.draw(this.latest); }).observe(this.chart);
  }
  setBaud(b: number): void { this.baud = b; BAUDS.forEach((v, i) => this.bauds[i].setAttribute('aria-pressed', String(v === b))); const t = wire(259, b); this.cost.textContent = `Une image occupe le câble pendant ${nb(t, 1)} ms, soit ${nb(Math.floor(1000 / t))} images par seconde au plus.`; this.cost.className = t > 66 ? 'bad' : 'muted'; }
  packet(m: Msg): void {
    const now = performance.now(); if (this.frozen || !this.root.offsetParent || now - this.last < 180) return; this.last = now;
    this.px = bytes(m.px); this.seq.textContent = `n° ${nb(m.seq)}`; this.xor.textContent = hex(m.xor);
    this.px.forEach((v, i) => { const c = this.cells[i]; c.textContent = hex(v); c.style.background = `rgb(${v * 2},${v * 2},${v * 2})`; c.style.color = v > 62 ? '#0b0c12' : '#fff'; });
  }
  telemetry(t: Telemetry): void {
    if (this.frozen || !this.root.offsetParent) return; this.latest = t;
    this.title.textContent = `259 octets partent, ${t.line.length + 1} reviennent`; this.raw.textContent = t.line;
    if (this.said.dataset.c !== String(t.decision)) { this.said.dataset.c = String(t.decision); this.said.style.background = CLASS_CSS[t.decision]; this.said.style.color = CLASS_TEXT[t.decision]; this.said.replaceChildren(sign(t.decision), h('strong', {}, SHORT[t.decision])); }
    const rows: [string, string][] = [['Trame', nb(t.n)], ['Avant le vote', SHORT[t.raw]], ['Confiance', `${nb(t.confidence * 100, 0)} %`], ['Distance', t.distance ? `${nb(t.distance, 0)} cm` : "pas d'écho"], ['Inférence', ms(t.us / 1000)], ['Sorties int8', t.logits.join('  ')]];
    this.reply.replaceChildren(...rows.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));
    this.draw(t);
  }
  /** Ink computes, yellow travels on the cable, grey waits: the colour says what kind of time it is. */
  private draw(t: Telemetry): void {
    const st = t.stages, back = Math.min(st.wait, wire(t.line.length + 1, this.baud)), idle = st.wait - back, full = Math.max(320, this.chart.clientWidth), INK = 'var(--encre)', WIRE = 'var(--jaune)', WAIT = 'var(--pierre2)';
    const seg: [string, number, 0 | 1, string, string][] = [['Capture', st.capture, 0, INK, 'image 64×64'], ['Passerelle', st.gateway, 0, INK, '16×16 int8'], ['Aller', st.uart, 0, WIRE, '259 octets'], ['Attente', idle, 1, WAIT, 'sonar, boucle'], ['Inférence', st.inference, 1, INK, 'réseau int8'], ['Retour', back, 1, WIRE, `${t.line.length + 1} octets`]];
    const total = seg.reduce((a, q) => a + q[1], 0), X0 = 64, W = full - X0 - 2, k = W / total, Y = [34, 104], el: SVGElement[] = []; let x = X0;
    for (const [i, name] of ['PC', 'ESP32'].entries()) el.push(s('line', { x1: X0, x2: X0 + W, y1: Y[i] + 17, y2: Y[i] + 17, class: 'base' }), s('text', { x: 0, y: Y[i] + 22, class: 'lane' }, name));
    for (const [name, v, lane, color, note] of seg) {
      const y = Y[lane], w = Math.max(2, v * k), r = s('rect', { x, y, width: Math.max(2, w - 2), height: 34, rx: Math.min(6, w / 3), fill: color }); hint(r, () => `${name} : ${ms(v)} (${note})`); el.push(r);
      if (w > 74) { const end = x + w / 2 + 62 > full; el.push(s('text', { x: end ? full - 2 : x + w / 2 - 1, y: lane ? y + 52 : y - 9, class: 'mark', style: end ? 'text-anchor:end' : '' }, `${name}, ${ms(v)}`)); }
      if (color === WIRE) { const down = name === 'Aller'; el.push(s('path', { d: down ? `M${x + 1} ${Y[0] + 36}L${x + w - 3} ${Y[1] - 3}` : `M${x + 1} ${Y[1] - 2}L${x + w - 3} ${Y[0] + 37}`, class: 'hop', 'marker-end': 'url(#arrow)' })); }
      x += w;
    }
    this.chart.setAttribute('viewBox', `0 0 ${full} 164`); this.chart.setAttribute('height', '164');
    this.chart.replaceChildren(s('defs', {}, s('marker', { id: 'arrow', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto' }, s('path', { d: 'M0 0L8 4L0 8z', fill: 'var(--encre)' }))), ...el);
    this.chart.setAttribute('aria-label', `Dernier échange : ${nb(total, 0)} ms`);
  }
}
