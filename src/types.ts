export const FIXED_TICK_RATE = 60;
export const FIXED_DT = 1 / FIXED_TICK_RATE;

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. +1 (left)
  drift: boolean;
  /** Parking hold (e.g. starting-grid countdown): cancels motion without reversing. */
  hold?: boolean;
}

/**
 * Compact per-tick vehicle state used for both visual interpolation and
 * deterministic multi-ghost playback (completely immune to frameskips).
 */
export const FRAME_STRIDE = 10;
export const FLAG_GROUNDED = 1 << 0;
export const FLAG_DRIFTING = 1 << 1;
export const FLAG_BRAKING = 1 << 2;

export interface VehiclePose {
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  steerAngle: number;
  wheelSpin: number;
  flags: number;
}

export interface GhostRecording {
  id: string;
  carId: string;
  lapNumber: number;
  lapTimeSec: number;
  tickRate: number;
  frameCount: number;
  /** Packed Float32Array of length frameCount * FRAME_STRIDE */
  data: Float32Array;
  colorHex: number;
  createdAt: number;
}

export interface SerializedGhostRecording {
  id: string;
  /** Optional for backwards compatibility with ghosts saved before multi-car support. */
  carId?: string;
  lapNumber: number;
  lapTimeSec: number;
  tickRate: number;
  frameCount: number;
  data: number[];
  colorHex: number;
  createdAt: number;
}

export interface PhysicsParams {
  maxSpeed: number;
  reverseMaxSpeed: number;
  engineAccel: number;
  brakeDecel: number;
  coastDrag: number;
  steerRate: number;
  steerLowSpeedBoost: number;
  lateralGrip: number;
  driftGrip: number;
  driftSteerBoost: number;
  gravity: number;
  suspensionRest: number;
  suspensionStiffness: number;
  suspensionDamping: number;
  wallRestitution: number;
}

export interface CameraParams {
  minHeight: number;
  maxHeight: number;
  pitchTiltRatio: number; // Z back-offset relative to height
  lookAheadMax: number;
  followSmoothing: number;
  zoomSmoothing: number;
}

export const DEFAULT_PHYSICS_PARAMS: PhysicsParams = {
  maxSpeed: 29,
  reverseMaxSpeed: 10,
  engineAccel: 34,
  brakeDecel: 42,
  coastDrag: 3.4,
  steerRate: 2.95,
  steerLowSpeedBoost: 1.25,
  lateralGrip: 12.5,
  driftGrip: 4.0,
  driftSteerBoost: 1.32,
  gravity: 28,
  suspensionRest: 0.56,
  suspensionStiffness: 68,
  suspensionDamping: 11.5,
  wallRestitution: 0.35,
};

export const DEFAULT_CAMERA_PARAMS: CameraParams = {
  minHeight: 16.5,
  maxHeight: 31.5,
  pitchTiltRatio: 0.52,
  lookAheadMax: 10.5,
  followSmoothing: 6.5,
  zoomSmoothing: 3.2,
};
