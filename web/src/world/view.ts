import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Building, LAYER_CEILING, LAYER_HELPER } from './building';
import { Truth, groundTruth, rng, sonar } from './geometry';
import { DEFAULT_OPTICS, EdgeCamera, Fault, isp } from './sensor';
import { Walker } from './walker';
import { keepClicks } from '../ui/dom';

export type CamMode = 'suivre' | 'plan' | 'poitrine';

/** The 3D test world: walker, spectator cameras, chest camera and ultrasonic sensor. */
export class WorldView {
  readonly building = new Building();
  readonly walker = new Walker(this.building);
  readonly eye = new EdgeCamera();
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 140);
  readonly first = new THREE.PerspectiveCamera(62, 1, 0.04, 60);
  readonly controls: OrbitControls;
  mode: CamMode = 'suivre';
  fault: Fault = 'none';
  distance = 0;
  private rnd = rng(77); private last = new THREE.Vector3(); private touched = -1e9; private still = 0;

  constructor(readonly renderer: THREE.WebGLRenderer, pane: HTMLElement) {
    this.eye.camera.layers.enable(LAYER_CEILING); this.first.layers.enable(LAYER_CEILING);
    this.camera.layers.enable(LAYER_HELPER);
    keepClicks(pane); this.controls = new OrbitControls(this.camera, pane);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.1, minDistance: 1.8, maxDistance: 45, maxPolarAngle: 1.42 });
    this.controls.addEventListener('start', () => { this.touched = performance.now(); });
    this.controls.addEventListener('end', () => { this.touched = performance.now(); });
    this.setMode('suivre');
  }
  setMode(m: CamMode): void {
    this.mode = m; const w = this.walker; this.controls.enabled = m !== 'poitrine'; this.last.set(w.x, 0, w.z); this.touched = -1e9;
    if (m === 'plan') { this.controls.target.set(-1.2, 0, -13.5); this.camera.position.set(21, 26, 1); }
    else { const s = Math.sin(w.yaw), c = Math.cos(w.yaw); this.controls.target.set(w.x - s * 1.1, 0.9, w.z - c * 1.1); this.camera.position.set(w.x + s * 3.2, 4.4, w.z + c * 3.2); }
    this.controls.update();
  }
  /** One sensor reading: 64x64 image after the camera ISP, distance and what a perfect observer would say. */
  capture(): { image: Uint8Array; cm: number; truth: Truth } {
    const pose = this.walker.camera(), raw = this.eye.capture(this.renderer, this.building.scene, pose);
    const image = isp(raw, { ...DEFAULT_OPTICS, motion: Math.min(1.5, this.still * 0.6) }, this.fault, this.rnd);
    this.distance = sonar(pose, this.building.colliders, this.rnd);
    return { image, cm: this.distance, truth: groundTruth(pose, this.building.colliders) };
  }
  tick(dt: number, color: number): void {
    const w = this.walker; this.building.update(dt); w.sync(dt, this.distance, color); w.helpers(this.mode !== 'poitrine');
    this.still = Math.hypot(w.x - this.last.x, w.z - this.last.z) / Math.max(dt, 1e-3);
    if (this.mode === 'suivre') {
      const dx = w.x - this.last.x, dz = w.z - this.last.z, idle = performance.now() - this.touched > 3500;
      this.camera.position.x += dx; this.camera.position.z += dz; this.controls.target.x += dx; this.controls.target.z += dz;
      if (idle) {
        const s = Math.sin(w.yaw), c = Math.cos(w.yaw), k = 1 - Math.exp(-dt * 1.8), goal = new THREE.Vector3(w.x - s * 1.1, 0.9, w.z - c * 1.1);
        this.controls.target.lerp(goal, k); const o = this.camera.position.clone().sub(this.controls.target), sp = new THREE.Spherical().setFromVector3(o);
        const d = Math.atan2(Math.sin(w.yaw - sp.theta), Math.cos(w.yaw - sp.theta)); sp.theta += d * k; sp.radius += (5.4 - sp.radius) * k; sp.phi += (0.84 - sp.phi) * k;
        this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(sp));
      }
    }
    this.last.set(w.x, 0, w.z);
    if (this.mode === 'poitrine') { const p = w.camera(); this.first.position.set(p.x, p.y, p.z); this.first.rotation.set(p.pitch, p.yaw, p.roll, 'YXZ'); } else this.controls.update();
  }
  get active(): THREE.PerspectiveCamera { return this.mode === 'poitrine' ? this.first : this.camera; }
}
