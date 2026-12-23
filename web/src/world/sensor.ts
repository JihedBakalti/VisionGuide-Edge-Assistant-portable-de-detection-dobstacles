import * as THREE from 'three';
import { Pose } from './geometry';
import { Rnd } from './kit';

export const FRAME = 64;                 // the CdC asks for a 64x64 capture, reduced to 16x16 by the gateway
const RENDER = 128;                      // rendered larger, then averaged like a real sensor would

export type Fault = 'none' | 'cover' | 'dark' | 'glare' | 'blur' | 'dirt' | 'tilt';
export const FAULTS: readonly Fault[] = ['cover', 'dark', 'glare', 'blur', 'dirt'];

export interface Optics {
  target: number;      // auto-exposure target mean
  strength: number;    // 0 = fixed exposure, 1 = full auto-exposure
  gamma: number; contrast: number;
  blur: number;        // defocus radius in pixels
  motion: number;      // horizontal motion blur in pixels
  noise: number; vignette: number;
}
export const DEFAULT_OPTICS: Optics = { target: 0.46, strength: 0.8, gamma: 1, contrast: 1, blur: 0.5, motion: 0, noise: 0.018, vignette: 0.18 };

/** Renders what the chest camera sees and returns a 64x64 luminance image (sRGB, 0..1). */
export class EdgeCamera {
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.04, 60);
  private rt = new THREE.WebGLRenderTarget(RENDER, RENDER, { samples: 4, colorSpace: THREE.SRGBColorSpace });
  private raw = new Uint8Array(RENDER * RENDER * 4);

  setPose(p: Pose): void {
    this.camera.position.set(p.x, p.y, p.z);
    this.camera.rotation.set(p.pitch, p.yaw, p.roll, 'YXZ');
    if (this.camera.fov !== p.fov) { this.camera.fov = p.fov; this.camera.updateProjectionMatrix(); }
    this.camera.updateMatrixWorld();
  }

  capture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, pose: Pose): Float32Array {
    this.setPose(pose);
    const prev = renderer.getRenderTarget(), scissor = renderer.getScissorTest();
    renderer.setScissorTest(false);
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, this.camera);
    renderer.readRenderTargetPixels(this.rt, 0, 0, RENDER, RENDER, this.raw);
    renderer.setRenderTarget(prev);
    renderer.setScissorTest(scissor);
    const out = new Float32Array(FRAME * FRAME), k = RENDER / FRAME, a = this.raw;
    for (let y = 0; y < FRAME; y++) for (let x = 0; x < FRAME; x++) {
      let s = 0;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
        const q = ((RENDER - 1 - (y * k + j)) * RENDER + x * k + i) * 4;
        s += 0.299 * a[q] + 0.587 * a[q + 1] + 0.114 * a[q + 2];
      }
      out[y * FRAME + x] = s / (255 * k * k);
    }
    return out;
  }
}

function boxBlur(img: Float32Array, rx: number, ry: number): Float32Array {
  const N = FRAME;
  const pass = (src: Float32Array, r: number, step: number, line: number) => {
    if (r < 0.3) return src;
    const out = new Float32Array(N * N), R = Math.ceil(r), edge = r - (R - 1), norm = 2 * (R - 1) + 1 + 2 * edge;
    for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
      let s = 0;
      for (let k = -R; k <= R; k++) { const q = Math.max(0, Math.min(N - 1, b + k)); s += src[a * line + q * step] * (Math.abs(k) === R ? edge : 1); }
      out[a * line + b * step] = s / norm;
    }
    return out;
  };
  return pass(pass(img, rx, 1, N), ry, N, 1);
}

const gauss = (r: Rnd) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

/** Image signal processor of a cheap webcam: auto-exposure, gamma, blur, vignette, noise, plus lens faults. */
export function isp(scene: Float32Array, o: Optics, fault: Fault, r: Rnd, severity = 1): Uint8Array {
  const N = FRAME;
  let img: Float32Array = Float32Array.from(scene), noise = o.noise, maxGain = 2.2;
  const seed = r() * 10;
  if (fault === 'cover') {
    // finger, sleeve or coat over the lens: dark, soft, a little light leaking from one side
    const a = r() * 6.28, leak = 0.05 + r() * 0.22, lvl = 0.02 + r() * 0.1;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const d = ((x / N - 0.5) * Math.cos(a) + (y / N - 0.5) * Math.sin(a)) + 0.5;
      img[y * N + x] = lvl + leak * Math.max(0, d - 0.55) * 2 + img[y * N + x] * 0.02;
    }
    maxGain = 1.3; noise += 0.02;
  } else if (fault === 'dark') {
    const k = 0.015 + r() * 0.05; for (let i = 0; i < img.length; i++) img[i] *= k; maxGain = 1.6; noise += 0.035;
  } else if (fault === 'glare') {
    const cx = N * (0.2 + 0.6 * r()), cy = N * (0.1 + 0.6 * r()), R = N * (0.55 + r() * 0.8);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const d = Math.hypot(x - cx, y - cy) / R; img[y * N + x] = img[y * N + x] * 0.5 + 0.55 + 1.1 * Math.exp(-d * d * 1.6);
    }
  } else if (fault === 'blur') {
    img = boxBlur(boxBlur(img, 9 * severity + r() * 5, 9 * severity + r() * 5), 6, 6);
  } else if (fault === 'dirt') {
    for (let q = 0; q < 7 + r() * 7; q++) {
      const cx = r() * N, cy = r() * N, R = N * (0.1 + r() * 0.2), v = r() < 0.7 ? 0.06 : 0.85;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const w = Math.max(0, Math.min(1, 1.6 - (Math.hypot(x - cx, y - cy) / R) * (1.1 + 0.25 * Math.sin(seed + x * 0.2))));
        img[y * N + x] = img[y * N + x] * (1 - w) + v * w;
      }
    }
  }
  if (fault !== 'glare') {
    let m = 0; for (const v of img) m += v; m /= img.length;
    const g = Math.pow(Math.max(0.5, Math.min(maxGain, o.target / Math.max(m, 1e-3))), o.strength);
    for (let i = 0; i < img.length; i++) img[i] *= g;
  }
  img = boxBlur(img, o.blur + o.motion, o.blur);
  const out = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = Math.pow(Math.max(0, img[y * N + x]), o.gamma);
    v = (v - 0.5) * o.contrast + 0.5;
    const d = ((x / N - 0.5) ** 2 + (y / N - 0.5) ** 2) * 2; v *= 1 - o.vignette * d;
    v += gauss(r) * noise;
    out[y * N + x] = Math.max(0, Math.min(255, Math.round(v * 255)));
  }
  return out;
}
