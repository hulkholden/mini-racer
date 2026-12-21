import * as THREE from 'three';
import { createCarRig, type CarAssetTemplate, type CarVisualRig } from '../car/carModel';

function createShowroomCheckerTexture(): THREE.CanvasTexture {
  const size = 512;
  const cells = 8;
  const step = size / cells;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#e3e8f2' : '#aeb7c9';
      ctx.fillRect(x * step, y * step, step, step);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(18, 18);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Dedicated Car Select 3D showroom scene:
 * Places the selected car squarely in the center of the screen on a crisp checkerboard plane
 * with studio 3-point lighting, gentle turntable rotation, and responsive framing.
 */
export class CarShowroom {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private readonly turntable = new THREE.Group();
  private currentRig: CarVisualRig | null = null;
  private spinAngle = Math.PI * 0.22; // Flattering front-3/4 opening angle
  private popImpulse = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(36, aspect, 0.2, 120);
    this.updateFraming(aspect);

    this.scene.background = new THREE.Color('#161c28');
    this.scene.fog = new THREE.Fog('#161c28', 12, 38);

    // Studio lighting: crisp overhead daylight + cool cyan rim + soft bounce
    const hemi = new THREE.HemisphereLight('#f6f9ff', '#2d3748', 0.95);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff8ec', 1.75);
    keyLight.position.set(5.5, 9.5, 6.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 26;
    const s = 4.2;
    keyLight.shadow.camera.left = -s;
    keyLight.shadow.camera.right = s;
    keyLight.shadow.camera.top = s;
    keyLight.shadow.camera.bottom = -s;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#66d9ff', 0.85);
    rimLight.position.set(-5.0, 4.0, -6.5);
    this.scene.add(rimLight);

    // Crisp checkerboard showroom plane
    const floorGeo = new THREE.PlaneGeometry(80, 80);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: createShowroomCheckerTexture(),
      roughness: 0.72,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.scene.add(this.turntable);
  }

  private updateFraming(aspect: number): void {
    this.camera.aspect = aspect;
    // Pull back gently on narrow/portrait viewports so even tall vehicles (like Sundae Van)
    // stay 100% framed in the exact center of the screen
    const narrowScale = aspect < 1.15 ? 1.15 / Math.max(0.55, aspect) : 1.0;
    const dist = 5.65 * narrowScale;
    this.camera.position.set(0, 2.05 * Math.sqrt(narrowScale), dist);
    this.camera.lookAt(0, 0.58, 0);
    this.camera.updateProjectionMatrix();
  }

  resize(aspect: number): void {
    this.updateFraming(aspect);
  }

  setCar(template: CarAssetTemplate): void {
    if (this.currentRig) {
      this.turntable.remove(this.currentRig.root);
      this.currentRig = null;
    }
    // rideHeightOffset = 0 places the bottom of the tires cleanly flush on y = 0 checkerboard
    const rig = createCarRig(template, { ghost: false, rideHeightOffset: 0 });
    // Slight stylish front-wheel pose
    rig.setWheelAnimation(0.22, 0);
    this.turntable.add(rig.root);
    this.currentRig = rig;
    this.triggerPop();
  }

  /** Fun little spring bounce when switching cars or honking in the showroom! */
  triggerPop(): void {
    this.popImpulse = 1.0;
  }

  update(dt: number): void {
    const safeDt = Math.min(0.05, dt);
    this.spinAngle += safeDt * 0.42;
    this.turntable.rotation.y = this.spinAngle;

    if (this.popImpulse > 0.001) {
      this.popImpulse = Math.max(0, this.popImpulse - safeDt * 3.6);
      const bounce = Math.sin(this.popImpulse * Math.PI) * 0.16;
      const squash = 1 + Math.sin(this.popImpulse * Math.PI * 2) * 0.035;
      this.turntable.position.y = bounce;
      this.turntable.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    } else {
      this.turntable.position.y = 0;
      this.turntable.scale.set(1, 1, 1);
    }
  }
}
