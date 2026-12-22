import { buildDeskRunTrack } from '../track/deskRunTrack';
import { buildFigureEightTrack } from '../track/figureEightTrack';
import type { BuiltTrack } from '../track/trackTypes';

export interface LevelDefinition {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly accentColor: string;
  /** Factory returning the Three.js scene group, Rapier colliders, checkpoints, and preview framing. */
  readonly build: () => BuiltTrack | Promise<BuiltTrack>;
}

/**
 * Add new tracks here. Each entry automatically slots into Level Select (with live 3D
 * sweeping preview), per-level ghost persistence, lap timing, and Rapier collision setup.
 */
export const LEVEL_CATALOG: readonly LevelDefinition[] = [
  {
    id: 'desk-run',
    name: 'DESK RUN',
    subtitle: 'TWO DESKS · RULER BRIDGE · FOLDER JUMP',
    accentColor: '#22c55e',
    build: buildDeskRunTrack,
  },
  {
    id: 'figure-8-test',
    name: 'FIGURE-8 TEST',
    subtitle: 'CHECKERBOARD CROSSING · CENTER JUMP',
    accentColor: '#ff922b',
    build: buildFigureEightTrack,
  },
];

export function getLevelById(id: string): LevelDefinition {
  return LEVEL_CATALOG.find((l) => l.id === id) ?? LEVEL_CATALOG[0]!;
}
