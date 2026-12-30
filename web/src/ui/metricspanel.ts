import { Msg } from '../io/link';
import { follow, Stop } from '../nav';
import { SHORT, h, hint, icon, ms, nb, s, sign } from './dom';

type Row = [name: string, goal: string, value: string, ok: boolean | null, where: Stop, note?: string];
const FR: Record<string, string> = { v1: 'V1 (S4)', 'v2-s': 'V2-S', 'v2-m': 'V2-M', 'v2-l': 'V2-L', 'v2-ds': 'V2-DS', 'v2-m32': 'V2-M en 32×32' };
export const STAGE_NAMES = ['Capture', 'Passerelle', 'Câble, aller', 'Attente et retour', 'Inférence'];
const STAGE_FILL = ['var(--encre)', 'var(--encre)', 'var(--jaune)', 'var(--pierre2)', 'var(--encre)'];

/** Live figures against the targets of the specification, plus the offline report. */
export class MetricsPanel {
  readonly root: HTMLElement;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private report: any = null; private live: Msg | null = null; private stages: number[] = [];
  private title = h('h2', {}, 'Exigences du cahier des charges'); private tiles = h('div', { class: 'tiles' }); private table = h('tbody'); private matrix = h('table', { class: 'matrix' }); private drift = h('div', { class: 'drift' });
  private segs = STAGE_NAMES.map((_, i) => h('i', { style: `background:${STAGE_FILL[i]}` })); private total = h('strong', {}, '–'); private keys = STAGE_NAMES.map(() => h('b', {}, '–')); private plot = s('svg', { class: 'plot', role: 'img', 'aria-label': 'Justesse de chaque architecture selon son coût de calcul' }) as SVGSVGElement; private models = h('tbody');

  constructor(send: (m: Msg) => void) {
    this.segs.forEach((e, i) => hint(e, () => `${STAGE_NAMES[i]} : ${ms(this.stages[i])}`));
    this.root = h('section', { class: 'panel metrics', 'aria-label': 'Mesures' },
      h('div', { class: 'head' }, this.title, follow('monde', 'Monde')), this.tiles,
      h('div', { class: 'budget' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Où passe le temps, de la caméra à l\'alerte'), h('button', { class: 'quiet', onclick: () => send({ t: 'metrics.reset' }) }, 'Remettre à zéro')), h('div', { class: 'lat' }, ...this.segs, this.total), h('div', { class: 'keys' }, ...STAGE_NAMES.map((n, i) => h('span', { style: `--k:${STAGE_FILL[i]}` }, `${n} `, this.keys[i])), h('span', { class: 'goal' }, 'bande entière : objectif de 300 ms'))),
      h('div', { class: 'cols' },
        h('div', {}, h('h3', {}, 'Exigence par exigence'), h('table', { class: 'spec' }, h('thead', {}, h('tr', {}, ...['Exigence', 'Cible', 'Mesuré', 'Atteint'].map((t) => h('th', {}, t)))), this.table),
          h('p', { class: 'muted' }, 'La justesse est mesurée sur des images de synthèse ; la mesure sur images réelles (S5) reste à faire. Le temps ESP32 est estimé en comptant les cycles du code machine, à confirmer sur une vraie carte.')),
        h('div', {}, h('h3', {}, 'Ce que la carte confond'), this.matrix, h('p', { class: 'muted' }, 'En ligne, la vérité du monde 3D ; en colonne, la décision de la carte après vote.'), h('h3', {}, 'Dérive : part de réponses « AUTRE » sur 5 minutes'), this.drift)),
      h('div', {}, h('h3', {}, 'Pourquoi cette architecture : justesse dans un bâtiment inconnu, selon le calcul'), this.plot as unknown as HTMLElement,
        h('details', {}, h('summary', {}, 'Voir les valeurs'), h('table', { class: 'spec' }, h('thead', {}, h('tr', {}, ...['Modèle', 'Paramètres', 'Multiplications', 'Scènes de test', 'Bâtiment inconnu'].map((t) => h('th', {}, t)))), this.models)), h('p', { class: 'muted' }, "Même durée d'entraînement pour toutes (13 époques), avant quantification.")));
    new ResizeObserver(() => this.drawPlot()).observe(this.plot); void this.refresh();
  }
  private rows = new Map<string, { value: HTMLElement; state: HTMLElement; note: string; ok: boolean | null | undefined }>();
  async refresh(): Promise<void> { try { this.report = await (await fetch('/api/report')).json(); this.draw(); this.drawPlot(); } catch { /* the server is not there yet */ } }
  metrics(m: Msg): void { this.live = m; if (this.root.offsetParent) this.draw(); }
  latency(st: number[]): void {
    this.stages = [...st]; if (!this.root.offsetParent) return; const sum = st.reduce((a, b) => a + b, 0);
    st.forEach((v, i) => { this.segs[i].style.width = `${(v / 300) * 100}%`; this.keys[i].textContent = ms(v); }); this.total.textContent = ms(sum);
  }

  draw(): void {
    const l = this.live, r = this.report, M = r?.metrics, E = r?.esp32;
    const tile = (label: string, value: string, note: string) => h('div', { class: 'tile' }, h('span', {}, label), h('strong', {}, value), h('em', {}, note));
    this.tiles.replaceChildren(
      tile('Justesse après vote', l?.voted != null ? `${nb(l.voted, 1)} %` : '–', l ? `${nb(l.scored)} images avec vérité connue` : ''),
      tile('Capteur → alerte', ms(l?.latency.p95), '95 % des images font mieux'),
      tile('Danger vu → alerte', ms(l?.alert.p50), l?.alert.n ? `médiane sur ${l.alert.n} alerte${l.alert.n > 1 ? 's' : ''}, vote compris` : 'vote compris, aucune alerte encore'),
      tile('Images perdues', l ? nb(l.dropped) : '–', 'câble occupé'));
    const rows: Row[] = [];
    if (M) {
      rows.push(['Justesse, scènes de test', '≥ 85 %', `${nb(M.int8.test.accuracy, 1)} %`, M.int8.test.accuracy >= 85, 'modele', `${nb(M.images.test)} images de synthèse. Tolérant aux zones de transition : ${nb(M.int8.test.accuracy_tolerant, 1)} %`]);
      rows.push(['Justesse, bâtiment inconnu', '≥ 85 %', `${nb(M.int8.building.accuracy, 1)} %`, M.int8.building.accuracy >= 85, 'modele', `Tolérant aux zones de transition : ${nb(M.int8.building.accuracy_tolerant, 1)} %`]);
      rows.push(['Tables du modèle', '≤ 500 Ko', `${nb(M.flash_model_bytes / 1024, 1)} Ko`, M.flash_model_bytes <= 500 * 1024, 'modele']);
    }
    if (E?.flash_bytes) rows.push(['Programme en Flash', '≤ 500 Ko', `${nb(E.flash_bytes / 1024, 0)} Ko`, E.flash_bytes <= 500 * 1024, 'carte'], ['RAM globale', '≤ 240 Ko', `${nb(E.ram_bytes / 1024, 0)} Ko`, E.ram_bytes <= 240 * 1024, 'carte']);
    if (E?.inference_us) rows.push(['Inférence ESP32, estimée', '≤ 50 ms', ms(E.inference_us / 1000), E.inference_us <= 50000, 'modele']);
    rows.push(['Capteur → alerte', '≤ 300 ms', ms(l?.latency.p95), l?.latency.p95 != null ? l.latency.p95 <= 300 : null, 'liaison']);
    rows.push(['C identique à Python', '100 %', l?.checked ? `${nb((100 * l.identical) / l.checked, l.identical === l.checked ? 0 : 2)} %` : '–', l?.checked ? l.identical === l.checked : null, 'modele']);
    rows.push(['Fausses alertes', '≤ 3 en 10 min', l?.false_per_10min != null ? nb(l.false_per_10min, 1) : 'après 30 s', l?.false_per_10min != null ? l.false_per_10min <= 3 : null, 'monde', l ? `${l.false_alarms} en ${nb(l.active_s, 0)} s` : undefined]);
    const done = rows.filter((q) => q[3] != null), good = done.filter((q) => q[3]).length; this.title.textContent = `${good} exigence${good > 1 ? 's' : ''} atteinte${good > 1 ? 's' : ''} sur ${rows.length}${done.length < rows.length ? `, ${rows.length - done.length} en cours de mesure` : ''}`;
    // rows are kept and updated in place: rebuilding them while the mouse is down would lose the click
    if (rows.map((q) => q[0]).join() !== [...this.rows.keys()].join()) {
      this.rows.clear(); this.table.replaceChildren(...rows.map(([a, b, , , where]) => { const value = h('td', { class: 'num' }), state = h('td'), row = { value, state, note: '', ok: undefined as boolean | null | undefined }, tr = h('tr', {}, h('td', {}, h('a', { href: `#${where}` }, a)), h('td', {}, b), value, state); hint(tr, () => row.note || a); this.rows.set(a, row); return tr; }));
    }
    for (const [a, , c, ok, , note] of rows) {
      const r = this.rows.get(a)!; r.note = note ?? ''; if (r.value.textContent !== c) r.value.textContent = c; if (r.ok === ok) continue; r.ok = ok;
      r.state.className = ok == null ? 'muted' : ok ? 'good' : 'bad'; r.state.replaceChildren(ok == null ? 'en cours' : icon(ok ? 'check' : 'cross'), ok == null ? '' : ok ? 'oui' : 'non');
    }

    const cm: number[][] = l?.confusion ?? Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
    this.matrix.replaceChildren(h('tr', {}, h('th'), ...SHORT.map((n, i) => h('th', { title: n }, sign(i), h('span', { class: 'sr' }, n)))), ...cm.map((row, i) => { const sum = row.reduce((a, b) => a + b, 0); return h('tr', {}, h('th', {}, SHORT[i]), ...row.map((v, j) => { const f = sum ? v / sum : 0, td = h('td', { style: `background:color-mix(in oklab, var(--encre) ${Math.round(f * 92)}%, var(--fond));color:${f > 0.45 ? '#fff' : 'var(--encre)'}` }, v ? nb(v) : ''); hint(td, () => `${SHORT[i]} annoncé comme ${SHORT[j]} : ${nb(v)} (${nb(f * 100, 0)} %)`); return td; })); }));

    const share = (l?.drift.share ?? 0) * 100, alarm = l?.drift.alarm;
    this.drift.replaceChildren(h('div', { class: 'track' }, h('i', { style: `width:${Math.min(100, share)}%;background:${alarm ? 'var(--escalier)' : 'var(--encre)'}` }), h('u')), h('p', { class: alarm ? 'bad' : 'muted' }, `${alarm ? 'Dérive : ' : ''}${nb(share, 0)} %, alerte au-delà de 20 %.`));
  }
  /** One point per architecture: how much it computes against how right it is in a place it never saw. */
  private drawPlot(): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ab: any[] = (this.report?.ablation ?? []).filter(Boolean).sort((a: any, b: any) => a.macs - b.macs), best = this.report?.metrics?.arch, W = this.plot.clientWidth; if (!ab.length || !W) return;
    const H = 250, L = 46, R = 90, T = 40, B = 40, x = (m: number) => L + ((Math.log10(m) - 4.4) / (6.35 - 4.4)) * (W - L - R), y = (v: number) => T + ((87 - v) / (87 - 76)) * (H - T - B), el: SVGElement[] = [];
    for (const v of [77, 79, 81, 83, 85]) el.push(s('line', { x1: L, x2: W - 8, y1: y(v), y2: y(v), class: v === 85 ? 'goal' : 'grid' }), s('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, `${v} %`));
    el.push(s('text', { x: L + 6, y: y(85) - 8, class: 'strong' }, 'objectif'));
    for (const [m, t] of [[50000, '50 000'], [200000, '200 000'], [1000000, '1 million']] as const) el.push(s('text', { x: x(m), y: H - 16, 'text-anchor': 'middle' }, t)); el.push(s('text', { x: W - 8, y: H - 16, 'text-anchor': 'end' }, W > 640 ? 'multiplications par image' : ''));
    for (const a of ab) {
      const v = a.building.strict as number, me = a.arch === best, g = s('g', { class: me ? 'dot me' : 'dot' }, s('circle', { cx: x(a.macs), cy: y(v), r: 16, class: 'hit' }), s('circle', { cx: x(a.macs), cy: y(v), r: me ? 10 : 6 }), s('text', me ? { x: x(a.macs), y: y(v) - 18, 'text-anchor': 'middle' } : { x: x(a.macs) + 12, y: y(v) + (a.arch === 'v2-m32' ? 14 : 5) }, `${FR[a.arch] ?? a.arch}${me ? ', retenu' : ''}`)); hint(g, () => `${FR[a.arch] ?? a.arch} : ${nb(v, 1)} % dans le bâtiment inconnu, ${nb(a.test.strict, 1)} % sur les scènes de test, ${nb(a.params)} paramètres`); el.push(g);
    }
    this.plot.setAttribute('viewBox', `0 0 ${W} ${H}`); this.plot.setAttribute('height', String(H)); this.plot.replaceChildren(...el);
    this.models.replaceChildren(...ab.map((a) => h('tr', { class: a.arch === best ? 'chosen' : '' }, h('td', {}, FR[a.arch] ?? a.arch), h('td', { class: 'num' }, nb(a.params)), h('td', { class: 'num' }, nb(a.macs)), h('td', { class: 'num' }, `${nb(a.test.strict, 1)} %`), h('td', { class: 'num' }, `${nb(a.building.strict, 1)} %`))));
  }
}
