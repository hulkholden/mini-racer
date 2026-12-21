import * as THREE from 'three';
import type { TrackPreviewCameraConfig } from '../track/trackTypes';

/**
 * Zoomed-out sweeping orbital camera for the Main Menu & Level Select backdrop,
 * showcasing panoramic views of the selected level.
 */
export class LevelPreviewCamera {
  readonly camera: THREE.PerspectiveCamera;
  private angle = 0.55;
  private readonly lookTarget = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.5, 320);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  resetAngle(startAngle = 0.55): void {
    this.angle = startAngle;
  }

  update(dt: number, config: TrackPreviewCameraConfig): void {
    const safeDt = Math.min(0.05, dt);
    this.angle += safeDt * config.orbitSpeed;

    const targetFov = config.fov ?? 44;
    if (this.camera.fov !== targetFov) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    // Gentle elliptical sweep with subtle elevation wave so the whole track reads dramatically
    const x = config.target.x + Math.cos(this.angle) * config.radiusX;
    const z = config.target.z + Math.sin(this.angle) * config.radiusZ;
    const y = config.baseHeight + Math.sin(this.angle * 1.5) * config.heightWave;

    this.camera.position.set(x, y, z);

    // Subtle look-target drift across the center so the sweep feels alive and cinematic
    this.lookTarget.set(
      config.target.x + Math.sin(this.angle * 0.7) * 6.5,
      config.target.y,
      config.target.z + Math.cos(this.angle * 0.9) * 4.5,
    );
    this.camera.lookAt(this.lookTarget);
  }
}
