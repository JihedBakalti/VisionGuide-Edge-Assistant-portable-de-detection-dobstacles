import { Building } from './building';
import { AUTRE, ESCALIER, LIBRE, MUR, PERSONNE } from './geometry';
import { Fault } from './sensor';
import { START_Z, Walker } from './walker';

/** What the user feels: the class recognised from the beep, `unknown` for a vibration alone, null for silence. */
export type Felt = number | 'unknown' | null;

export interface Step { id: string; title: string; expect: number; state: 'todo' | 'now' | 'ok' | 'fail'; gap: number | null }
type Phase = 'walk' | 'warned' | 'detour' | 'hit' | 'turn' | 'cover' | 'done';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const toward = (w: Walker, x: number, z: number) => Math.atan2(-(x - w.x), -(z - w.z));

/**
 * A guided walk through the demo building. The walker only knows what the buzzer and the motor say:
 * unplug them, or break the program, and nobody stops before the obstacle.
 */
export class Mission {
  running = false;
  caption = '';
  fault: Fault = 'none';
  steps: Step[] = [];
  collisions = 0;
  onEnd: (() => void) | null = null;
  private i = 0; private phase: Phase = 'walk'; private t = 0; private held = 0; private blocked = 0; private route: [number, number][] = [];

  constructor(private readonly w: Walker, private readonly b: Building) { this.clear(); }

  private clear(): void {
    const s = (id: string, title: string, expect: number): Step => ({ id, title, expect, state: 'todo', gap: null });
    this.steps = [s('person', 'Personne au milieu du couloir', PERSONNE), s('box', 'Cartons au sol', PERSONNE), s('door', "Porte fermée de l'amphi", MUR), s('up', 'Escalier montant', ESCALIER), s('down', 'Escalier descendant', ESCALIER), s('cover', 'Objectif masqué', AUTRE)];
    this.i = 0; this.collisions = 0; this.fault = 'none';
  }
  start(): void {
    this.clear(); this.b.restart(); Object.assign(this.w, { x: 0, z: START_Z, yaw: 0, slip: 0 }); this.running = true;
    this.go([[0, -11.6]], 'Marche dans le couloir. La canne et la carte cherchent la voie libre.');
  }
  stop(): void { this.running = false; this.caption = ''; this.fault = 'none'; }

  private go(route: [number, number][], caption: string): void { this.route = route; this.phase = 'walk'; this.t = 0; this.held = 0; this.caption = caption; if (this.steps[this.i]) this.steps[this.i].state = 'now'; }
  private enter(p: Phase, caption: string): void { this.phase = p; this.t = 0; this.caption = caption; }
  private get step(): Step { return this.steps[this.i]; }

  private next(): void {
    this.i++; const w = this.w;
    switch (this.step?.id) {
      case 'box': return this.go([[0, -16]], 'La personne a laissé le passage. On continue.');
      case 'door': return this.go([[0.05, -16.5], [0, -27.7]], "Entrée dans le hall, tout droit vers l'amphi.");
      case 'up': return this.go([[-1.2, -24.6], [-2.2, -24], [-8.4, -24]], "Demi-tour vers la gauche : l'escalier monte à l'étage.");
      case 'down': return this.go([[w.x + 1.5, -24], [6.6, -24]], "Traversée du hall. L'escalier descendant est le danger le plus grave.");
      case 'cover': this.fault = 'cover'; return this.enter('cover', "Une manche couvre l'objectif : la carte doit avouer qu'elle ne sait pas.");
      default: this.running = false; this.fault = 'none'; this.phase = 'done';
        this.caption = this.steps.every((s) => s.state === 'ok') ? 'Parcours terminé : les six situations ont été signalées à temps.' : `Parcours terminé : ${this.steps.filter((s) => s.state === 'ok').length} situations sur 6 signalées à temps.`;
        this.onEnd?.();
    }
  }
  /** Is the hazard of the current step really the one in front? */
  private near(): boolean {
    const w = this.w, id = this.step.id;
    return id === 'person' ? w.z < -4.6 : id === 'box' ? w.z < -10 : id === 'door' ? w.z < -25.6 : id === 'up' ? w.x < -4.9 && this.route.length === 1 : id === 'down' ? w.x > 2.9 : false;
  }
  private steer(dt: number, speed: number): boolean {
    const w = this.w, [x, z] = this.route[0], d = Math.hypot(x - w.x, z - w.z), err = wrap(toward(w, x, z) - w.yaw);
    const v = Math.abs(err) > 0.7 ? 0 : speed; w.move(v, 0, Math.max(-1.9, Math.min(1.9, err * 4)), dt);
    if (d < 0.25) { if (this.route.length > 1) this.route.shift(); else return true; }
    return false;
  }

  update(dt: number, felt: Felt): void {
    if (!this.running) return;
    const w = this.w, s = this.step; this.t += dt;
    const alarm = felt !== null && felt !== LIBRE && felt !== AUTRE;
    if (this.phase === 'walk') {
      const gap = w.clearance();
      if (this.near() && alarm && gap > 0.45) {
        s.state = 'ok'; s.gap = gap; w.move(0, 0, 0, dt);
        const m = gap.toFixed(1).replace('.', ',');
        this.enter('warned', { person: `Double bip et vibration : arrêt à ${m} m. « Pardon ! »`, box: `Obstacle signalé à ${m} m : on contourne par la droite.`, door: `Bip grave : porte à ${m} m. Arrêt.`, up: `Bips aigus : escalier montant à ${m} m.`, down: `Bips aigus : le vide est à ${m} m. Arrêt.` }[s.id] ?? '');
        return;
      }
      // someone cutting across is not the planned hazard: stop, let them pass, then carry on
      if (gap < 0.36 && !this.near() && (this.blocked += dt) < 6) { w.move(0, 0, 0, dt); return; }
      if (gap >= 0.36) this.blocked = 0;
      if (gap < 0.36) {
        this.collisions++; s.state = 'fail'; s.gap = gap; w.move(0, 0, 0, dt);
        this.enter('hit', s.id === 'down' ? "Aucune alerte : arrêt de sécurité de la simulation au bord des marches." : alarm ? "Alerte trop tardive : choc contre l'obstacle." : "Aucune alerte reçue : choc contre l'obstacle."); return;
      }
      // an alert outside a planned hazard: wait, then go on slowly if nothing clears it
      if (alarm || felt === AUTRE) this.held += dt; else this.held = Math.max(0, this.held - dt * 2);
      const waiting = alarm && this.held < 3.2, slow = this.held > 0.3;
      if (waiting) w.move(0, 0, 0, dt); else if (this.steer(dt, slow ? 0.38 : 0.95)) { s.state = 'fail'; this.next(); }
      return;
    }
    if (this.phase === 'warned') {
      w.move(0, 0, 0, dt);
      if (s.id === 'person') { if (this.t > 1.1) this.b.stepAside(); if (this.t > 2.9) this.next(); }
      else if (s.id === 'box') { if (this.t > 1.2) { this.enter('detour', this.caption); this.route = [[0.62, w.z - 0.7], [0.66, -13.9], [0.05, -15.4]]; } }
      else if (this.t > 2.4) this.next();
      return;
    }
    if (this.phase === 'detour') { if (this.steer(dt, 0.6)) this.next(); return; }
    if (this.phase === 'hit') {
      if (this.t < 0.5) w.move(-0.5, 0, 0, dt); else w.move(0, 0, 0, dt);
      if (this.t > 2.6) { if (s.id === 'person') { this.b.stepAside(); if (this.t > 4) this.next(); } else if (s.id === 'box') { this.enter('detour', 'La canne trouve le côté libre.'); this.route = [[0.66, w.z + 0.05], [0.66, -13.9], [0.05, -15.4]]; } else this.next(); }
      return;
    }
    if (this.phase === 'cover') {
      w.move(0, 0, 0, dt);
      if (this.t > 0.6 && felt === AUTRE && s.state !== 'ok') { s.state = 'ok'; this.caption = "« AUTRE » : rappel discret, aucune voie n'est annoncée libre."; }
      if (this.t > 5) { if (s.state !== 'ok') s.state = 'fail'; this.fault = 'none'; this.next(); }
    }
  }
}
