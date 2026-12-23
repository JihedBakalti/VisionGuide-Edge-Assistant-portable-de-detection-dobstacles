import { basicSetup } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { cpp } from '@codemirror/lang-cpp';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Diagnostic, lintGutter, setDiagnostics } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';
import { follow } from '../nav';
import { h, nb } from './dom';

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13.5px', backgroundColor: '#fff' }, '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.55' }, '.cm-content': { caretColor: '#0b0c12' },
  '.cm-gutters': { backgroundColor: '#fff', color: '#767a85', border: 'none' }, '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#f4f3f0' }, '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: '#ffe48a' },
});
const colors = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword], color: '#0b0c12', fontWeight: '700' }, { tag: [t.typeName, t.standard(t.typeName)], color: '#00588f' }, { tag: [t.string, t.character], color: '#9a3a08' },
  { tag: [t.number, t.bool], color: '#7a2b8c' }, { tag: [t.lineComment, t.blockComment], color: '#666a76', fontStyle: 'italic' }, { tag: [t.function(t.variableName), t.function(t.definition(t.variableName))], color: '#1a3f9c' }, { tag: t.processingInstruction, color: '#7a5200' },
]);
interface Diag { file: string; line: number; col: number; kind: string; message: string }

/** Firmware editor and serial monitor. */
export class CodePanel {
  readonly root: HTMLElement;
  private view: EditorView; private states = new Map<string, EditorState>(); private original: Record<string, string> = {}; private file = 'visionguide.ino';
  private tabs = h('div', { class: 'filetabs', role: 'tablist' }); private out = h('div', { class: 'console', tabindex: '0', 'aria-label': 'Moniteur série' }); private status = h('span', { class: 'muted', role: 'status' }, '');
  private go: HTMLButtonElement; private showTelemetry = false; private lines = 0;

  constructor(private readonly build: (files: Record<string, string>) => void) {
    const box = h('div', { class: 'editor' });
    this.view = new EditorView({ parent: box, state: EditorState.create({ doc: '' }) });
    this.go = h('button', { class: 'primary', title: 'Ctrl + S', onclick: () => this.upload() }, 'Compiler et téléverser');
    const tele = h('input', { type: 'checkbox', onchange: () => { this.showTelemetry = tele.checked; } });
    this.root = h('section', { class: 'panel code', 'aria-label': 'Programme de la carte' },
      h('div', { class: 'head' }, h('h2', {}, 'Programme embarqué'), follow('modele', 'Modèle')),
      h('div', { class: 'row' }, this.go, h('button', { onclick: () => this.restore() }, "Rétablir l'original"), this.status), this.tabs, box,
      h('div', { class: 'console-box' }, h('div', { class: 'row' }, h('h3', {}, 'Moniteur série'), h('label', { class: 'check' }, tele, 'Trames $VG'), h('button', { class: 'quiet', onclick: () => this.clear() }, 'Effacer')), this.out));
  }
  private state(doc: string): EditorState { return EditorState.create({ doc, extensions: [basicSetup, cpp(), syntaxHighlighting(colors), theme, lintGutter(), keymap.of([{ key: 'Mod-s', run: () => { this.upload(); return true; }, preventDefault: true }])] }); }
  load(files: Record<string, string>): void {
    if (this.states.size) return;                            // keep the student's edits after a reconnection
    for (const [n, text] of Object.entries(files)) this.states.set(n, this.state(text));
    this.original = { ...files }; this.view.setState(this.states.get(this.file)!); this.draw();
  }
  private draw(): void { this.tabs.replaceChildren(...[...this.states.keys()].map((n) => h('button', { role: 'tab', 'aria-selected': String(n === this.file), onclick: () => this.open(n) }, n))); }
  private open(n: string): void { this.states.set(this.file, this.view.state); this.file = n; this.view.setState(this.states.get(n)!); this.draw(); }
  /** Shows where a constant is defined, so a cable can be followed into the program. */
  find(word: string): void {
    for (const [n, st] of [[this.file, this.view.state] as const, ...this.states]) {
      const at = st.doc.toString().indexOf(word); if (at < 0) continue;
      if (n !== this.file) this.open(n); this.view.dispatch({ selection: { anchor: at, head: at + word.length }, effects: EditorView.scrollIntoView(at, { y: 'center' }) }); this.view.focus(); return;
    }
  }
  /** The editor measures itself again once it is on screen. */
  shown(): void { this.view.requestMeasure(); this.out.scrollTop = this.out.scrollHeight; }
  files(): Record<string, string> { this.states.set(this.file, this.view.state); return Object.fromEntries([...this.states].map(([n, st]) => [n, st.doc.toString()])); }
  upload(): void { this.build(this.files()); }
  private async restore(): Promise<void> {
    const r = await fetch('/api/firmware/original').then((q) => q.json()).catch(() => this.original); this.states.clear(); this.load(r); this.upload();
  }
  building(): void { this.go.disabled = true; this.status.textContent = 'Compilation…'; this.status.className = 'muted'; }
  result(m: { ok: boolean; log: string; diagnostics: Diag[]; seconds: number }): void {
    this.go.disabled = false; const errors = m.diagnostics.filter((d) => d.kind === 'error').length;
    this.status.className = m.ok ? 'good' : 'bad'; this.status.textContent = m.ok ? `Téléversé (${nb(m.seconds, 1)} s)` : `${errors || 1} erreur${errors > 1 ? 's' : ''} de compilation`;
    const first = m.diagnostics.find((d) => d.kind === 'error' && this.states.has(d.file)); if (first && first.file !== this.file) this.open(first.file);
    const doc = this.view.state.doc, ds: Diagnostic[] = m.diagnostics.filter((d) => d.file === this.file && d.line <= doc.lines).map((d) => { const l = doc.line(d.line), from = Math.min(l.to, l.from + Math.max(0, d.col - 1)); return { from, to: Math.max(from, l.to), severity: d.kind === 'error' ? 'error' : 'warning', message: d.message }; });
    this.view.dispatch(setDiagnostics(this.view.state, ds));
    if (first) { const l = doc.line(Math.min(doc.lines, first.line)); this.view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) }); }
    if (!m.ok) m.log.split('\n').filter((l) => /error/.test(l)).slice(0, 6).forEach((l) => this.print(0, l, 'error'));
  }
  clear(): void { this.out.replaceChildren(); this.lines = 0; }
  print(us: number, line: string, kind: string): void {
    if (kind === 'telemetry' && !this.showTelemetry) return;
    const stick = this.out.scrollTop + this.out.clientHeight > this.out.scrollHeight - 30;
    this.out.append(h('p', { class: kind }, h('time', {}, us ? nb(us / 1e6, 3) : '     '), line)); if (++this.lines > 300) { this.out.firstElementChild?.remove(); this.lines--; }
    if (stick) this.out.scrollTop = this.out.scrollHeight;
  }
}
