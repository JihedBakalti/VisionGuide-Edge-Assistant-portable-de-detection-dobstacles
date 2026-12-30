import { Truth } from '../world/geometry';
import { FRAME } from '../world/sensor';

/** What was recorded with the demonstration film: distance and right answer for every image, and where each situation starts. */
export interface Track { fps: number; cm: number[]; truth: [label: number, alt: number, ambiguous: number][]; chapters: { t: number; title: string }[] }
export type MediaError = 'refused' | 'absent' | 'busy' | 'unreadable';

/** Video file or webcam as an image source: centre crop, 64x64 luminance, like the world camera. */
export class Media {
  readonly video = document.createElement('video');
  track: Track | null = null;
  private cv = Object.assign(document.createElement('canvas'), { width: FRAME, height: FRAME });
  private mid = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  private stream: MediaStream | null = null; private url = ''; private turn = 0;
  constructor(host: HTMLElement) { Object.assign(this.video, { muted: true, playsInline: true, loop: true }); host.appendChild(this.video); }

  /** Each opening resolves to null, or to the reason why there is no image. One overtaken by another choice stays silent. */
  async demo(): Promise<MediaError | null> {
    const mine = this.stop(), track = await fetch('demo/parcours.json').then((r) => (r.ok ? (r.json() as Promise<Track>) : null)).catch(() => null);
    if (mine !== this.turn) return null; if (!track) return 'absent'; this.track = track; return this.play('demo/parcours.mp4', mine);
  }
  async file(f: File): Promise<MediaError | null> { const mine = this.stop(); this.url = URL.createObjectURL(f); return this.play(this.url, mine); }
  async webcam(): Promise<MediaError | null> {
    const mine = this.stop();
    try {
      if (!navigator.mediaDevices) return 'refused';
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'environment' }, audio: false });
      if (mine !== this.turn) { stream.getTracks().forEach((t) => t.stop()); return null; }      // the user has moved on: the camera must not stay on
      this.stream = stream; this.video.srcObject = stream; await this.video.play(); return null;
    } catch (e) {
      if (mine !== this.turn) return null; const n = (e as Error).name; return n === 'NotAllowedError' || n === 'SecurityError' ? 'refused' : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'absent' : 'busy';
    }
  }
  private async play(src: string, mine: number): Promise<MediaError | null> { this.video.src = src; try { await this.video.play(); return null; } catch { return mine === this.turn ? 'unreadable' : null; } }
  /** Closes whatever is open and returns the number of the new turn. */
  stop(): number {
    this.video.pause(); this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.track = null; this.video.srcObject = null; this.video.removeAttribute('src'); this.video.load();
    if (this.url) URL.revokeObjectURL(this.url); this.url = ''; return ++this.turn;
  }
  get ready(): boolean { return this.video.readyState >= 2 && this.video.videoWidth > 0; }
  /** Distance and right answer recorded with the image on screen, for the demonstration film only. */
  get recorded(): { cm: number; truth: Truth } | null {
    const t = this.track; if (!t) return null; const i = Math.min(t.cm.length - 1, Math.floor(this.video.currentTime * t.fps + 0.01)), [label, alt, amb] = t.truth[i];
    return { cm: t.cm[i], truth: { label, alt, ambiguous: amb === 1, distance: t.cm[i] > 0 ? t.cm[i] / 100 : Infinity } };
  }
  capture(): Uint8Array {
    const v = this.video, s = Math.min(v.videoWidth, v.videoHeight), m = this.mid.getContext('2d')!, g = this.cv.getContext('2d', { willReadFrequently: true })!;
    // two steps so that every source pixel counts, as the averaging of the training camera does
    m.imageSmoothingQuality = g.imageSmoothingQuality = 'high'; m.drawImage(v, (v.videoWidth - s) / 2, (v.videoHeight - s) / 2, s, s, 0, 0, 256, 256); g.drawImage(this.mid, 0, 0, FRAME, FRAME);
    const a = g.getImageData(0, 0, FRAME, FRAME).data, out = new Uint8Array(FRAME * FRAME);
    for (let i = 0; i < out.length; i++) out[i] = Math.round(0.299 * a[i * 4] + 0.587 * a[i * 4 + 1] + 0.114 * a[i * 4 + 2]);
    return out;
  }
}
