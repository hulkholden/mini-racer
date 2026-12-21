import * as THREE from 'three';

export interface TrackSpawn {
  position: THREE.Vector3;
  headingYaw: number; // radians, 0 = -Z, +PI/2 = -X (standard Three.js Y-up yaw)
}

export interface CheckpointGate {
  index: number;
  center: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  halfWidth: number;
}

export interface TrackColliderData {
  groundVertices: Float32Array;
  groundIndices: Uint32Array;
  wallVertices: Float32Array;
  wallIndices: Uint32Array;
}

export interface TrackPreviewCameraConfig {
  target: THREE.Vector3;
  radiusX: number;
  radiusZ: number;
  baseHeight: number;
  heightWave: number;
  orbitSpeed: number; // radians per second
  fov?: number;
}

export interface BuiltTrack {
  group: THREE.Group;
  colliderData: TrackColliderData;
  spawn: TrackSpawn;
  checkpoints: CheckpointGate[];
  startGate: CheckpointGate;
  previewCamera: TrackPreviewCameraConfig;
  sampleHeight: (x: number, z: number) => number;
  distanceToRoad: (x: number, z: number) => number;
  roadHalfWidth: number;
  dispose: () => void;
}
