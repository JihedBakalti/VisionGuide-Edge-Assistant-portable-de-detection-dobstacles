import * as THREE from 'three';
import { Rnd, Style, surface } from './kit';
export { Kit } from './kit';
export type { Style } from './kit';

/** Fixed look of the demo building: off-white walls, terrazzo floor, oak doors, dark-green trim. */
export function rngStyle(r: Rnd): Style {
  return {
    wall: surface('paint', 0xd9d5c8, r, 2.4, 0.9, true),
    floor: surface('terrazzo', 0xa8a295, r, 1.8, 0.5, true),
    ceil: surface('paint', 0xe9e7e0, r, 2),
    door: surface('wood', 0x9b6b3f, r, 1, 0.55),
    frame: new THREE.MeshStandardMaterial({ color: 0x2f4a43, roughness: 0.55 }),
    step: surface('concrete', 0xb1aca0, r, 1, 0.8, true),
    riser: surface('concrete', 0x716d66, r, 1, 0.85, true),
    nosing: new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.7 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x2f4a43, roughness: 0.6 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x8b9396, roughness: 0.3, metalness: 0.8 }),
    glow: new THREE.MeshBasicMaterial({ color: 0xfffdf5 }),
  };
}
