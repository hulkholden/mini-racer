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
];

export function getCarById(id: string): CarDefinition {
  return CAR_CATALOG.find((c) => c.id === id) ?? CAR_CATALOG[0]!;
}
