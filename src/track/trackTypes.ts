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

export interface TrackPropAssetStats {
  readonly propCount: number;
  readonly uniqueAssets: number;
  readonly visualTriangles: number;
  readonly wallColliderTriangles: number;
  readonly groundColliderTriangles: number;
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
  /** Optional off-track factor at (x, z) in [0..1] (0 = inside road/chalk, 1 = fully off-track). */
  sampleOffTrack?: (x: number, z: number) => number;
  roadHalfWidth: number;
  /** Y coordinate below which a falling car triggers a respawn/reset (defaults to -8). */
  fallResetY?: number;
  /** Delay in seconds before placing the car back on track after falling off. */
  respawnDelaySec?: number;
  /** Computes a safe on-track respawn pose from the last grounded pose and fall position. */
  getRespawnPoint?: (lastSafePos: THREE.Vector3, fallPos: THREE.Vector3) => TrackSpawn;
  /** Half-extent for the directional sun shadow camera frustum (defaults to 64). */
  shadowExtent?: number;
  /** Optional prop visual-vs-collider triangle budget telemetry for debug inspection. */
  propAssetStats?: TrackPropAssetStats;
  dispose: () => void;
}
