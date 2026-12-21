import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface CarVisualRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  frontSteerPivots: THREE.Object3D[];
  wheelSpinNodes: THREE.Object3D[];
  setWheelAnimation: (steerAngle: number, wheelSpin: number) => void;
  setVisualPitchRoll: (pitch: number, roll: number) => void;
  setGhostAppearance: (colorHex: number, opacity: number) => void;
}

export interface CarAssetTemplate {
  scene: THREE.Group;
  heightOffset: number;
}

/**
 * Loads the Sculta-generated low-poly car GLB and prepares a reusable template.
 * Because Sculta exports Z-up -> glTF Y-up (+Y front becomes -Z front), we verify
 * orientation and keep shared geometries for ultra-cheap ghost instancing/cloning.
 */
export async function loadCarAsset(url = './assets/car.glb'): Promise<CarAssetTemplate> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  const scene = gltf.scene;

  scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });

  // Compute bounding box to confirm ground contact offset (yMin -> 0)
  const box = new THREE.Box3().setFromObject(scene);
  const heightOffset = -box.min.y;

  return {
    scene,
    heightOffset,
  };
}

/**
 * Creates a car rig (either the solid player car or a translucent colored ghost car).
 * Re-centers wheel + rim geometries into local wheel pivots so front wheels steer
 * and all four wheels spin realistically during both live play and ghost playback.
 */
export function createCarRig(
  template: CarAssetTemplate,
  options?: {
    ghost?: boolean;
    ghostColorHex?: number;
    ghostOpacity?: number;
    rideHeightOffset?: number;
  },
): CarVisualRig {
  const isGhost = options?.ghost ?? false;
  const ghostColor = new THREE.Color(options?.ghostColorHex ?? 0x4de3ff);
  const ghostOpacity = options?.ghostOpacity ?? 0.42;
  const rideHeightOffset = options?.rideHeightOffset ?? 0.5;

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = template.heightOffset - rideHeightOffset;
  root.add(bodyGroup);

  const cloned = template.scene.clone(true);

  // Group wheel + matching rim parts by corner: fl, fr, rl, rr
  const cornerNames = ['fl', 'fr', 'rl', 'rr'] as const;
  const cornerParts = new Map<string, THREE.Mesh[]>();
  for (const c of cornerNames) cornerParts.set(c, []);

  const allMeshes: THREE.Mesh[] = [];
  cloned.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      allMeshes.push(obj as THREE.Mesh);
    }
  });

  const ghostMaterials: Array<{ mat: THREE.MeshStandardMaterial; isDarkPart: boolean }> = [];

  for (const mesh of allMeshes) {
    if (isGhost) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      const isDarkPart =
        mesh.name.includes('wheel') ||
        mesh.name.includes('window') ||
        mesh.name.includes('bumper') ||
        mesh.name.includes('spoiler');
      const baseColor = isDarkPart ? ghostColor.clone().multiplyScalar(0.35) : ghostColor;
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        emissive: ghostColor,
        emissiveIntensity: isDarkPart ? 0.12 : 0.32,
        roughness: 0.25,
        metalness: 0.1,
        transparent: true,
        opacity: isDarkPart ? ghostOpacity * 0.85 : ghostOpacity,
        depthWrite: false,
      });
      mesh.material = mat;
      ghostMaterials.push({ mat, isDarkPart });
    } else {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }

    for (const c of cornerNames) {
      if (mesh.name === `wheel_${c}` || mesh.name === `rim_${c}`) {
        cornerParts.get(c)!.push(mesh);
      }
    }
  }

  bodyGroup.add(cloned);

  const frontSteerPivots: THREE.Object3D[] = [];
  const wheelSpinNodes: THREE.Object3D[] = [];

  // Build local pivot hierarchies for each wheel corner by baking each wheel/rim
  // mesh's transform into bodyGroup Y-up space and recentering at its true center.
  root.updateMatrixWorld(true);
  const bodyInv = bodyGroup.matrixWorld.clone().invert();

  for (const c of cornerNames) {
    const parts = cornerParts.get(c)!;
    if (parts.length === 0) continue;

    const transformedGeos: Array<{ mesh: THREE.Mesh; geo: THREE.BufferGeometry }> = [];
    const cornerBox = new THREE.Box3();

    for (const m of parts) {
      const relMatrix = bodyInv.clone().multiply(m.matrixWorld);
      const geo = m.geometry.clone();
      geo.applyMatrix4(relMatrix);
      geo.computeBoundingBox();
      if (geo.boundingBox) {
        cornerBox.union(geo.boundingBox);
      }
      transformedGeos.push({ mesh: m, geo });
    }

    const centerLocal = new THREE.Vector3();
    cornerBox.getCenter(centerLocal);

    const steerPivot = new THREE.Group();
    steerPivot.position.copy(centerLocal);
    const spinPivot = new THREE.Group();
    steerPivot.add(spinPivot);
    bodyGroup.add(steerPivot);

    for (const { mesh: m, geo } of transformedGeos) {
      geo.translate(-centerLocal.x, -centerLocal.y, -centerLocal.z);
      geo.computeBoundingSphere();

      m.parent?.remove(m);
      m.geometry = geo;
      m.position.set(0, 0, 0);
      m.rotation.set(0, 0, 0);
      m.scale.set(1, 1, 1);
      spinPivot.add(m);
    }

    if (c === 'fl' || c === 'fr') {
      frontSteerPivots.push(steerPivot);
    }
    wheelSpinNodes.push(spinPivot);
  }

  return {
    root,
    bodyGroup,
    frontSteerPivots,
    wheelSpinNodes,
    setWheelAnimation(steerAngle: number, wheelSpin: number) {
      for (const p of frontSteerPivots) {
        p.rotation.y = steerAngle;
      }
      for (const w of wheelSpinNodes) {
        w.rotation.x = -wheelSpin;
      }
    },
    setVisualPitchRoll(pitch: number, roll: number) {
      bodyGroup.rotation.x = pitch;
      bodyGroup.rotation.z = roll;
    },
    setGhostAppearance(colorHex: number, opacity: number) {
      const nextColor = new THREE.Color(colorHex);
      const darkColor = nextColor.clone().multiplyScalar(0.35);
      for (const { mat, isDarkPart } of ghostMaterials) {
        mat.color.copy(isDarkPart ? darkColor : nextColor);
        mat.emissive.copy(nextColor);
        mat.opacity = isDarkPart ? opacity * 0.85 : opacity;
      }
    },
  };
}

/**
 * Lightweight ring-buffer skidmark decal system for drift feedback on the checkerboard.
 */
export class SkidMarkSystem {
  readonly mesh: THREE.InstancedMesh;
  private readonly maxMarks: number;
  private cursor = 0;
  private count = 0;
  private readonly dummy = new THREE.Object3D();

  constructor(maxMarks = 600) {
    this.maxMarks = maxMarks;
    const geo = new THREE.PlaneGeometry(0.24, 0.72);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x16181f,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, maxMarks);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  addMark(x: number, y: number, z: number, yaw: number, lengthScale = 1): void {
    this.dummy.position.set(x, y + 0.035, z);
    this.dummy.rotation.set(0, yaw, 0);
    this.dummy.scale.set(1, 1, lengthScale);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(this.cursor, this.dummy.matrix);
    this.cursor = (this.cursor + 1) % this.maxMarks;
    if (this.count < this.maxMarks) {
      this.count++;
      this.mesh.count = this.count;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    this.cursor = 0;
    this.count = 0;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
