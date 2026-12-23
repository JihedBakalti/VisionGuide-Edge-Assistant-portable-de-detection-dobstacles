import { bytes, Msg, Telemetry } from '../io/link';
import { follow } from '../nav';
import { CLASS_CSS, CLASS_TEXT, HEAT, SHORT, gray, h, hint, nb, sign } from './dom';

const GATE = 0.75, AUTRE = 4;
/** Inside the network, from left to right: what the board receives, what each layer keeps, the answer and the vote. */
export class ModelPanel {
  readonly root: HTMLElement;
  private input = h('canvas', { width: 16, height: 16 }); private layers = h('div', { class: 'convs' }); private bars: { row: HTMLElement; fill: HTMLElement; val: HTMLElement }[] = []; private title = h('h2', {}, 'Le réseau attend une image');
  private maps: HTMLCanvasElement[][] = []; private hidden = h('div', { class: 'dense' }); private facts = h('dl', { class: 'figures' }); private check = h('p', { class: 'check-line' }); private last = 0; private tops: number[][] = [];
  private seen: number[] = []; private vote = h('div', { class: 'vote' }); private voteKey = '';

  constructor() {
    const probs = h('div', { class: 'probs' });
    SHORT.forEach((n, i) => { const fill = h('i', { style: `background:${CLASS_CSS[i]}` }), val = h('span', { class: 'num' }, '–'), row = h('div', { class: 'prob' }, sign(i), h('span', { class: 'name' }, n), val, h('div', { class: 'track' }, fill, h('u'))); this.bars.push({ row, fill, val }); probs.append(row); });
    this.root = h('section', { class: 'panel model', 'aria-label': 'Modèle' },
      h('div', { class: 'head' }, this.title, follow('mesures', 'Mesures')),
      h('div', { class: 'flow' }, h('div', { class: 'layer in' }, this.input, h('b', {}, 'Entrée'), h('span', {}, '16×16, int8')), this.layers, h('div', { class: 'layer' }, this.hidden, h('b', {}, 'Dense'), h('span', { class: 'n' }, '')), h('div', { class: 'layer out' }, probs, h('b', {}, 'Réponse'), h('span', {}, 'trait blanc : seuil de 75 %'))),
      h('div', { class: 'after' }, this.vote, this.check), this.facts);
  }
  hello(m: Msg): void {
    const q = m.model, p = m.profile ?? {}; this.layers.replaceChildren(); this.maps = [];
    (q.convs as number[]).forEach((n, i) => {
      const cvs = Array.from({ length: n }, (_, k) => { const c = h('canvas', { width: 1, height: 1 }); hint(c, () => `Convolution ${i + 1}, filtre ${k + 1} : maximum ${this.tops[i]?.[k] ?? 0} sur 127`); return c; }); this.maps.push(cvs);
      this.layers.append(h('div', { class: 'layer', style: `--cols:${Math.ceil(n / 8)}` }, h('div', { class: 'maps' }, ...cvs), h('b', {}, `Conv ${i + 1}`), h('span', { class: 'n' }, `${n} filtres`)));
    });
    this.root.style.setProperty('--total', String((q.convs as number[]).reduce((a, n) => a + Math.ceil(n / 8), 0)));
    const rows: [string, string, string][] = [[nb(q.params), 'paramètres', ''], [`${nb(q.macs / 1e6, 2)} M`, 'multiplications par image', ''], [p.inference_us ? `${nb(p.inference_us / 1000, 1)} ms` : '–', "sur l'ESP32", 'estimé, cycles du code machine'], [`${nb(q.flash / 1024, 1)} Ko`, 'de tables en Flash', p.flash_bytes ? `programme complet : ${nb(p.flash_bytes / 1024, 0)}\u00a0Ko` : ''], [p.ram_bytes ? `${nb(p.ram_bytes / 1024, 0)} Ko` : '–', 'de RAM', 'sur les 320 Ko de la carte']];
    this.facts.replaceChildren(...rows.map(([v, a, n]) => h('div', {}, h('dd', {}, v), h('dt', {}, a, n ? h('small', {}, n) : null))));
  }
  packet(m: Msg): void { if (this.root.offsetParent) gray(this.input, bytes(m.px), 16, 16, 127); }
  telemetry(t: Telemetry): void {
    const top = t.probs[t.raw], kept = top >= GATE ? t.raw : AUTRE; this.seen = [...this.seen, kept].slice(-3);
    if (!this.root.offsetParent) return;
    this.title.textContent = top >= GATE ? `${SHORT[t.raw]}, sûr à ${nb(top * 100, 0)} %` : `Pas assez sûr : ${nb(top * 100, 0)} %`;
    this.bars.forEach((b, i) => { b.fill.style.width = `${t.probs[i] * 100}%`; b.val.textContent = `${nb(t.probs[i] * 100, 0)} %`; b.row.title = `Sortie int8 : ${t.logits[i]}`; b.row.classList.toggle('top', i === t.raw); });
    const key = `${this.seen.join()}|${t.decision}`;
    if (key !== this.voteKey) { this.voteKey = key; this.vote.replaceChildren(h('span', {}, 'Vote des trois dernières images'), ...this.seen.map((c) => h('i', { style: `background:${CLASS_CSS[c]};color:${CLASS_TEXT[c]}`, title: SHORT[c] }, sign(c))), h('span', { class: 'mini-rail', 'aria-hidden': 'true' }), h('strong', { style: `background:${CLASS_CSS[t.decision]};color:${CLASS_TEXT[t.decision]}` }, sign(t.decision), SHORT[t.decision])); }
    if (!t.maps || performance.now() - this.last < 160) return; this.last = performance.now();
    t.maps.forEach((e, i) => { const a = bytes(e), n = this.maps[i]?.length; if (!n) return; const side = Math.round(Math.sqrt(a.length / n)); this.tops[i] ??= []; this.maps[i].forEach((cv, k) => { const f = a.subarray(k * side * side, (k + 1) * side * side); let m = 0; for (const v of f) if (v > m) m = v; this.tops[i][k] = m; gray(cv, f, side, side, Math.max(24, m), HEAT); }); });
    if (t.hidden) { if (this.hidden.children.length !== t.hidden.length) { this.hidden.replaceChildren(...t.hidden.map((_, i) => { const e = h('i'); hint(e, () => `Neurone ${i + 1} : ${e.dataset.v} sur 127`); return e; })); this.hidden.parentElement!.querySelector('.n')!.textContent = `${t.hidden.length} neurones`; } t.hidden.forEach((v, i) => { const e = this.hidden.children[i] as HTMLElement; e.dataset.v = String(v); e.style.setProperty('--v', String(v / 127)); }); }
  }
  metrics(m: Msg): void { const ok = m.identical === m.checked; this.check.className = `check-line ${m.checked && !ok ? 'bad' : ''}`; this.check.textContent = m.checked ? `Le C de la carte et Python donnent ${ok ? 'exactement ' : ''}les mêmes sorties sur ${nb(m.identical)} images${ok ? '' : ` parmi ${nb(m.checked)}`}.` : 'Aucune image comparée pour le moment.'; }
}
