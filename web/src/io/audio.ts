/** The PC loudspeaker plays what the piezo buzzer really receives. */
export class Speaker {
  private ctx: AudioContext | null = null; private osc: OscillatorNode | null = null; private gain: GainNode | null = null;
  on = false;
  toggle(on = !this.on): void {
    this.on = on;
    if (on && !this.ctx) {
      this.ctx = new AudioContext(); this.osc = this.ctx.createOscillator(); this.osc.type = 'square'; this.gain = this.ctx.createGain(); this.gain.gain.value = 0;
      const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.5; this.osc.connect(this.gain).connect(f).connect(this.ctx.destination); this.osc.start();
    }
    if (on) void this.ctx!.resume(); else this.set(0, 0);
  }
  set(hz: number, volume: number): void { if (!this.ctx) return; const t = this.ctx.currentTime; if (hz > 0) this.osc!.frequency.setTargetAtTime(hz, t, 0.002); this.gain!.gain.setTargetAtTime(this.on ? volume * 0.07 : 0, t, 0.004); }
}
