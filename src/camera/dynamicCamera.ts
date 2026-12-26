import * as THREE from 'three';
import type { CameraParams } from '../types';

/**
 * Overhead angled Micro Machines-style dynamic camera:
 * - Tilted slightly from vertical so elevation, jumps, and car silhouette read vividly
 * - Smoothly shifts focus ahead of the car along its velocity/heading to reveal upcoming corners
 * - Zooms out dynamically at high speed and zooms in smoothly as the car slows to a halt
 */
export class DynamicOverheadCamera {
  readonly camera: THREE.PerspectiveCamera;
  private readonly targetPos = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly smoothLookAhead = new THREE.Vector3();
  private smoothHeight: number;
  private aspect: number;
  private initialized = false;

  constructor(aspect: number, params: CameraParams) {
    this.aspect = aspect;
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.5, 340);
    this.smoothHeight = params.minHeight * this.getAspectHeightScale();
  }

  private getAspectHeightScale(): number {
    // Pull camera higher on narrow/portrait viewports so horizontal track sightlines stay wide
    if (this.aspect >= 1.15) return 1.0;
    return Math.min(1.58, Math.sqrt(1.15 / Math.max(0.42, this.aspect)));
  }

  resize(aspect: number): void {
    this.aspect = aspect;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  snapTo(carPos: THREE.Vector3, params: CameraParams): void {
    this.smoothLookAhead.set(0, 0, 0);
    this.smoothHeight = params.minHeight * this.getAspectHeightScale();
    this.lookTarget.set(carPos.x, carPos.y * 0.5, carPos.z);
    const backOffset = this.smoothHeight * params.pitchTiltRatio;
    this.camera.position.set(
      this.lookTarget.x,
      this.smoothHeight + carPos.y * 0.45,
      this.lookTarget.z + backOffset,
    );
    this.camera.lookAt(this.lookTarget);
    this.initialized = true;
  }

  update(
    dt: number,
    carPos: THREE.Vector3,
    carVel: THREE.Vector3,
    carForward: THREE.Vector3,
    maxSpeed: number,
    params: CameraParams,
  ): void {
    if (!this.initialized) {
      this.snapTo(carPos, params);
      return;
    }

    const horizSpeed = Math.hypot(carVel.x, carVel.z);
    const speedRatio = Math.min(1, horizSpeed / Math.max(1, maxSpeed));
    // Smooth S-curve so zoom feels relaxed near 0 and opens up briskly as speed builds
    const zoomFactor = speedRatio * speedRatio * (3 - 2 * speedRatio);

    // Desired look-ahead: blends travel velocity (dominant when moving) with subtle nose bias
    const desiredAhead = new THREE.Vector3();
    if (horizSpeed > 0.6) {
      const velDirX = carVel.x / horizSpeed;
      const velDirZ = carVel.z / horizSpeed;
      const aheadDist = params.lookAheadMax * Math.pow(speedRatio, 0.85);
      // Blend 80% velocity direction + 20% car nose so drifting still shows exit line
      const dirX = velDirX * 0.8 + carForward.x * 0.2;
      const dirZ = velDirZ * 0.8 + carForward.z * 0.2;
      const dirLen = Math.hypot(dirX, dirZ) || 1;
      desiredAhead.set((dirX / dirLen) * aheadDist, 0, (dirZ / dirLen) * aheadDist);
    } else {
      // Tiny nose peek even near standstill so heading feels intentional
      const tinyPeek = Math.min(1.6, params.lookAheadMax * 0.14);
      desiredAhead.set(carForward.x * tinyPeek, 0, carForward.z * tinyPeek);
    }

    const followAlpha = 1 - Math.exp(-params.followSmoothing * dt);
    const zoomAlpha = 1 - Math.exp(-params.zoomSmoothing * dt);

    this.smoothLookAhead.lerp(desiredAhead, followAlpha);

    const aspectScale = this.getAspectHeightScale();
    const desiredHeight =
      THREE.MathUtils.lerp(params.minHeight, params.maxHeight, zoomFactor) * aspectScale;
    this.smoothHeight = THREE.MathUtils.lerp(this.smoothHeight, desiredHeight, zoomAlpha);

    const desiredLookX = carPos.x + this.smoothLookAhead.x;
    const desiredLookY = Math.max(0, carPos.y) * 0.45;
    const desiredLookZ = carPos.z + this.smoothLookAhead.z;

    this.lookTarget.x = THREE.MathUtils.lerp(this.lookTarget.x, desiredLookX, followAlpha * 1.35);
    this.lookTarget.y = THREE.MathUtils.lerp(this.lookTarget.y, desiredLookY, followAlpha);
    this.lookTarget.z = THREE.MathUtils.lerp(this.lookTarget.z, desiredLookZ, followAlpha * 1.35);

    const backOffset = this.smoothHeight * params.pitchTiltRatio;
    this.targetPos.set(
      this.lookTarget.x,
      this.smoothHeight + Math.max(0, carPos.y) * 0.5,
      this.lookTarget.z + backOffset,
    );

    this.camera.position.lerp(this.targetPos, Math.min(1, followAlpha * 1.6));
    this.camera.lookAt(this.lookTarget);
  }
}
