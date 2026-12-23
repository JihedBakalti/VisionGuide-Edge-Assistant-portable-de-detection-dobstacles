import { FRAME } from '../world/sensor';

/** Video file or webcam as an image source: centre crop, 64x64 luminance, like the world camera. */
export class Media {
  readonly video = document.createElement('video');
  private cv = Object.assign(document.createElement('canvas'), { width: FRAME, height: FRAME });
  private mid = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  private stream: MediaStream | null = null; private url = '';
  constructor(host: HTMLElement) { Object.assign(this.video, { muted: true, playsInline: true, loop: true }); host.appendChild(this.video); }

  async file(f: File): Promise<void> { this.stop(); this.url = URL.createObjectURL(f); this.video.src = this.url; this.video.classList.remove('mirror'); await this.video.play(); }
  async webcam(): Promise<void> {
    this.stop(); this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'environment' }, audio: false });
    this.video.srcObject = this.stream; await this.video.play();
  }
  stop(): void { this.video.pause(); this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.video.srcObject = null; this.video.removeAttribute('src'); if (this.url) URL.revokeObjectURL(this.url); this.url = ''; }
  get ready(): boolean { return this.video.readyState >= 2 && this.video.videoWidth > 0; }
  capture(): Uint8Array {
    const v = this.video, s = Math.min(v.videoWidth, v.videoHeight), m = this.mid.getContext('2d')!, g = this.cv.getContext('2d', { willReadFrequently: true })!;
    // two steps so that every source pixel counts, as the averaging of the training camera does
    m.imageSmoothingQuality = g.imageSmoothingQuality = 'high'; m.drawImage(v, (v.videoWidth - s) / 2, (v.videoHeight - s) / 2, s, s, 0, 0, 256, 256); g.drawImage(this.mid, 0, 0, FRAME, FRAME);
    const a = g.getImageData(0, 0, FRAME, FRAME).data, out = new Uint8Array(FRAME * FRAME);
    for (let i = 0; i < out.length; i++) out[i] = Math.round(0.299 * a[i * 4] + 0.587 * a[i * 4 + 1] + 0.114 * a[i * 4 + 2]);
    return out;
  }
}
