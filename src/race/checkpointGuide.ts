import * as THREE from 'three';
import type { CheckpointGate } from '../track/trackTypes';

/**
 * 3D visual recovery guide shown ONLY when the player misses a checkpoint:
 * - A pulsing translucent beacon gate & directional chevrons at the missed checkpoint
 * - A floating 3D pointer arrow orbiting the car and pointing straight toward the missed gate
 */
export class CheckpointGuide {
  readonly group = new THREE.Group();

  private readonly gateGroup = new THREE.Group();
  private readonly gateStrip: THREE.Mesh;
  private readonly leftPost: THREE.Mesh;
  private readonly rightPost: THREE.Mesh;
  private readonly gateStripMat: THREE.MeshBasicMaterial;
  private readonly postMat: THREE.MeshStandardMaterial;

  private readonly arrowGroup = new THREE.Group();
  private readonly arrowMat: THREE.MeshStandardMaterial;

  private pulseTime = 0;

  constructor() {
    this.group.visible = false;

    // 1. Glowing missed-gate ground strip (unit width, scaled per gate.halfWidth * 2)
    const stripGeo = new THREE.PlaneGeometry(1, 2.2);
    stripGeo.rotateX(-Math.PI / 2);
    this.gateStripMat = new THREE.MeshBasicMaterial({
      color: '#ff6b2b',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
    });
    this.gateStrip = new THREE.Mesh(stripGeo, this.gateStripMat);
    this.gateStrip.position.y = 0.065;
    this.gateStrip.renderOrder = 3;
    this.gateGroup.add(this.gateStrip);

    // Gate side beacon posts
    const postGeo = new THREE.CylinderGeometry(0.24, 0.3, 3.4, 12);
    this.postMat = new THREE.MeshStandardMaterial({
      color: '#ff5232',
      emissive: '#ff4518',
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.88,
      roughness: 0.35,
    });
    this.leftPost = new THREE.Mesh(postGeo, this.postMat);
    this.leftPost.position.set(-5, 1.7, 0);
    this.rightPost = new THREE.Mesh(postGeo, this.postMat);
    this.rightPost.position.set(5, 1.7, 0);
    this.gateGroup.add(this.leftPost, this.rightPost);

    // Three directional chevrons inside the gate pointing along local -Z (gate.forward)
    const chevShape = new THREE.Shape();
    chevShape.moveTo(0, 1.05);
    chevShape.lineTo(0.95, -0.35);
    chevShape.lineTo(0.45, -0.35);
    chevShape.lineTo(0, 0.32);
    chevShape.lineTo(-0.45, -0.35);
    chevShape.lineTo(-0.95, -0.35);
    chevShape.closePath();
    const chevGeo = new THREE.ShapeGeometry(chevShape);
    chevGeo.rotateX(-Math.PI / 2);
    const chevMat = new THREE.MeshBasicMaterial({
      color: '#ffe066',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
    });
    for (const offsetX of [-2.8, 0, 2.8]) {
      const chev = new THREE.Mesh(chevGeo, chevMat);
      chev.position.set(offsetX, 0.08, 0);
      chev.renderOrder = 4;
      this.gateGroup.add(chev);
    }

    this.group.add(this.gateGroup);

    // 2. Floating 3D pointer arrow near the car pointing toward the missed checkpoint (-Z tip)
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 1.15); // Tip (+Y becomes -Z after rotateX(-PI/2))
    arrowShape.lineTo(0.75, 0.05);
    arrowShape.lineTo(0.32, 0.05);
    arrowShape.lineTo(0.32, -0.75);
    arrowShape.lineTo(-0.32, -0.75);
    arrowShape.lineTo(-0.32, 0.05);
    arrowShape.lineTo(-0.75, 0.05);
    arrowShape.closePath();

    const arrowGeo = new THREE.ExtrudeGeometry(arrowShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 2,
    });
    arrowGeo.rotateX(-Math.PI / 2);
    arrowGeo.translate(0, -0.11, 0);

    this.arrowMat = new THREE.MeshStandardMaterial({
      color: '#ffc847',
      emissive: '#ff4d2e',
      emissiveIntensity: 0.75,
      roughness: 0.3,
      metalness: 0.1,
    });
    const arrowMesh = new THREE.Mesh(arrowGeo, this.arrowMat);
    arrowMesh.castShadow = false;
    arrowMesh.renderOrder = 8;
    this.arrowGroup.add(arrowMesh);
    this.group.add(this.arrowGroup);
  }

  hide(): void {
    this.group.visible = false;
  }

  update(dt: number, missedGate: CheckpointGate | null, carPos: THREE.Vector3): void {
    if (!missedGate) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    this.pulseTime += dt;
    const pulse = 0.5 + 0.5 * Math.sin(this.pulseTime * 7.5);

    // Position and orient gate beacon
    this.gateGroup.position.copy(missedGate.center);
    this.gateGroup.rotation.y = Math.atan2(-missedGate.forward.x, -missedGate.forward.z);
    this.gateStrip.scale.set(missedGate.halfWidth * 2, 1, 1);
    this.leftPost.position.x = -missedGate.halfWidth;
    this.rightPost.position.x = missedGate.halfWidth;

    this.gateStripMat.opacity = 0.28 + pulse * 0.32;
    this.postMat.emissiveIntensity = 0.55 + pulse * 0.75;

    // Position floating car arrow pointing horizontally toward the missed gate center
    const dx = missedGate.center.x - carPos.x;
    const dz = missedGate.center.z - carPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 3.2) {
      this.arrowGroup.visible = false;
    } else {
      this.arrowGroup.visible = true;
      const dirX = dx / dist;
      const dirZ = dz / dist;
      const bob = Math.sin(this.pulseTime * 6.0) * 0.14;
      const orbitDist = 2.65;
      this.arrowGroup.position.set(
        carPos.x + dirX * orbitDist,
        Math.max(0, carPos.y) + 1.45 + bob,
        carPos.z + dirZ * orbitDist,
      );
      this.arrowGroup.rotation.y = Math.atan2(-dirX, -dirZ);
      this.arrowMat.emissiveIntensity = 0.5 + pulse * 0.65;
    }
  }

  dispose(): void {
    const mats = new Set<THREE.Material>();
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry.dispose();
        const mList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mList) mats.add(m);
      }
    });
    for (const m of mats) m.dispose();
  }
}
