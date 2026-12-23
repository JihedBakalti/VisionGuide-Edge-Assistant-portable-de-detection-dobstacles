/** WebSocket to the PC server. Reconnects by itself; the last circuit is sent again after each connection. */
export interface Telemetry {
  seq: number; n: number; raw: number; decision: number; confidence: number; distance: number; us: number; logits: number[]; probs: number[];
  stages: { capture: number; gateway: number; uart: number; wait: number; inference: number }; total: number; same: boolean; line: string;
  truth: number | null; alt: number | null; ambiguous: boolean; maps?: string[]; hidden?: number[];
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Msg = { t: string } & Record<string, any>;

export class Link {
  private ws: WebSocket | null = null; private handlers = new Map<string, ((m: Msg) => void)[]>();
  open = false; private wait = 400;
  onState: ((open: boolean) => void) | null = null;

  on(t: string, f: (m: Msg) => void): void { this.handlers.set(t, [...(this.handlers.get(t) ?? []), f]); }
  connect(): void {
    const ws = (this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)); ws.binaryType = 'arraybuffer';
    ws.onopen = () => { this.open = true; this.wait = 400; this.onState?.(true); };
    ws.onmessage = (e) => { const m = JSON.parse(e.data as string) as Msg; this.handlers.get(m.t)?.forEach((f) => f(m)); };
    ws.onclose = () => { if (this.open) this.onState?.(false); this.open = false; setTimeout(() => this.connect(), this.wait); this.wait = Math.min(4000, this.wait * 1.6); };
  }
  send(m: Msg): void { if (this.open) this.ws!.send(JSON.stringify(m)); }
  /** Frame message: 16-byte header (see server/lab.py) then 64x64 bytes. */
  frame(seq: number, image: Uint8Array, cm: number, captureMs: number, truth: { label: number; alt: number; ambiguous: boolean } | null): void {
    if (!this.open || this.ws!.bufferedAmount > 40000) return;
    const b = new ArrayBuffer(16 + 4096), v = new DataView(b);
    v.setUint8(0, 1); v.setUint8(1, truth ? truth.label : 255); v.setUint8(2, truth ? truth.alt : 255); v.setUint8(3, truth?.ambiguous ? 1 : 0);
    v.setUint32(4, seq, true); v.setFloat32(8, cm, true); v.setFloat32(12, captureMs, true); new Uint8Array(b, 16).set(image); this.ws!.send(b);
  }
}
export const bytes = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
