import type { PhysicsParams } from '../types';

export interface CarDefinition {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly assetUrl: string;
  readonly rideHeightOffset: number;
  readonly accentColor: string;
  /** Optional per-car handling overrides (used when adding distinct vehicle classes later). */
  readonly physicsOverrides?: Partial<PhysicsParams>;
}

/**
 * Add new playable vehicles here. Each entry automatically appears in Car Select,
 * renders in the showroom turntable, and applies its model + optional handling overrides in-race.
 */
export const CAR_CATALOG: readonly CarDefinition[] = [
  {
    id: 'micro-gt',
    name: 'MICRO GT',
    subtitle: 'BALANCED ARCADE COUPE',
    assetUrl: './assets/car.glb',
    rideHeightOffset: 0.5,
    accentColor: '#ff4d42',
  },
  {
    id: 'police',
    name: 'SQUAD CRUISER',
    subtitle: 'HIGH-SPEED INTERCEPTOR',
    assetUrl: './assets/police.glb',
    rideHeightOffset: 0.5,
    accentColor: '#3b82f6',
    physicsOverrides: {
      maxSpeed: 31,
      engineAccel: 35,
      lateralGrip: 13.0,
    },
  },
  {
    id: 'ambulance',
    name: 'RESCUE VAN',
    subtitle: 'PLANTED EMERGENCY HAULER',
    assetUrl: './assets/ambulance.glb',
    rideHeightOffset: 0.5,
    accentColor: '#ef4444',
    physicsOverrides: {
      maxSpeed: 28,
      engineAccel: 33,
      lateralGrip: 14.5,
      steerRate: 2.8,
    },
  },
  {
    id: 'tractor',
    name: 'TURBO TRACTOR',
    subtitle: 'HIGH-TORQUE FARM RIG',
    assetUrl: './assets/tractor.glb',
    rideHeightOffset: 0.5,
    accentColor: '#22c55e',
    physicsOverrides: {
      maxSpeed: 26,
      engineAccel: 42,
      steerRate: 3.25,
      lateralGrip: 14.0,
    },
  },
  {
    id: 'ice-cream',
    name: 'SUNDAE VAN',
    subtitle: 'PLAYFUL DRIFT CRUISER',
    assetUrl: './assets/ice-cream.glb',
    rideHeightOffset: 0.5,
    accentColor: '#f472b6',
    physicsOverrides: {
      maxSpeed: 28,
      engineAccel: 34,
      lateralGrip: 11.0,
      driftGrip: 3.2,
      driftSteerBoost: 1.42,
    },
  },
  {
    id: 'food-truck',
    name: 'BURGER BUS',
    subtitle: 'SIZZLING STREET GRILL',
    assetUrl: './assets/food-truck.glb',
    rideHeightOffset: 0.5,
    accentColor: '#f59e0b',
    physicsOverrides: {
      maxSpeed: 28,
      engineAccel: 35,
      lateralGrip: 12.0,
      driftGrip: 3.6,
      driftSteerBoost: 1.38,
    },
  },
  {
    id: 'self-driving-car',
    name: 'SELF-DRIVING CAR',
    subtitle: 'AUTONOMOUS LIDAR CRUISER',
    assetUrl: './assets/self-driving-car.glb',
    rideHeightOffset: 0.5,
    accentColor: '#00d48f',
    physicsOverrides: {
      maxSpeed: 30,
      engineAccel: 38,
      lateralGrip: 15.0,
      steerRate: 3.15,
    },
  },
];

export function getCarById(id: string): CarDefinition {
  return CAR_CATALOG.find((c) => c.id === id) ?? CAR_CATALOG[0]!;
}
