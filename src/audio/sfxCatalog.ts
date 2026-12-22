export const SFX_ASSET_IDS = [
  'engine-idle',
  'engine-rev',
  'skid-loop',
  'wall-bump',
  'jump-land',
  'brake',
  'countdown-pip',
  'countdown-go',
  'horn',
  'ui-tick',
  'ui-confirm',
  'ui-back',
] as const;

export type SfxId = (typeof SFX_ASSET_IDS)[number];

export type SfxCategory = 'Engine' | 'Tires' | 'Impacts' | 'Countdown' | 'Fun' | 'UI';

export interface SfxCatalogEntry {
  readonly id: SfxId;
  readonly label: string;
  readonly category: SfxCategory;
  readonly description: string;
  readonly loop: boolean;
  readonly variantCount: number;
  readonly defaultGain: number;
  readonly pitchJitter: number;
  readonly trimStartSec?: number;
}

export const SFX_CATALOG: Readonly<Record<SfxId, SfxCatalogEntry>> = {
  'engine-idle': {
    id: 'engine-idle',
    label: 'Engine Idle',
    category: 'Engine',
    description: 'Seamless low-RPM electric slot car motor idle loop',
    loop: true,
    variantCount: 1,
    defaultGain: 0.28,
    pitchJitter: 0,
  },
  'engine-rev': {
    id: 'engine-rev',
    label: 'Engine Rev',
    category: 'Engine',
    description: 'Seamless high-speed electric slot car motor whine loop',
    loop: true,
    variantCount: 1,
    defaultGain: 0.42,
    pitchJitter: 0,
  },
  'skid-loop': {
    id: 'skid-loop',
    label: 'Drift Skid',
    category: 'Tires',
    description: 'Seamless playful rubber tire drift squeal loop',
    loop: true,
    variantCount: 1,
    defaultGain: 0.42,
    pitchJitter: 0,
  },
  'wall-bump': {
    id: 'wall-bump',
    label: 'Wall Bump',
    category: 'Impacts',
    description: 'Bouncy rubber/plastic barrier bonk (3 variants)',
    loop: false,
    variantCount: 3,
    defaultGain: 0.78,
    pitchJitter: 0.08,
  },
  'jump-land': {
    id: 'jump-land',
    label: 'Jump Landing',
    category: 'Impacts',
    description: 'Snappy suspension clunk + brief rubber tire chirp on touchdown (3 variants)',
    loop: false,
    variantCount: 3,
    defaultGain: 0.8,
    pitchJitter: 0.06,
  },
  brake: {
    id: 'brake',
    label: 'Brake Chirp',
    category: 'Tires',
    description: 'Short snappy toy tire brake squeak (3 variants)',
    loop: false,
    variantCount: 3,
    defaultGain: 0.62,
    pitchJitter: 0.06,
  },
  'countdown-pip': {
    id: 'countdown-pip',
    label: 'Countdown Pip (3-2-1)',
    category: 'Countdown',
    description: 'Crisp warm arcade synth countdown blip',
    loop: false,
    variantCount: 1,
    defaultGain: 0.72,
    pitchJitter: 0,
  },
  'countdown-go': {
    id: 'countdown-go',
    label: 'Countdown GO!',
    category: 'Countdown',
    description: 'Bright high-pitched celebratory start chime',
    loop: false,
    variantCount: 1,
    defaultGain: 0.78,
    pitchJitter: 0,
  },
  horn: {
    id: 'horn',
    label: 'Cute Car Horn',
    category: 'Fun',
    description: 'Cheerful miniature toy-car meep honk (press H)',
    loop: false,
    variantCount: 1,
    defaultGain: 0.72,
    pitchJitter: 0.04,
  },
  'ui-tick': {
    id: 'ui-tick',
    label: 'UI Snick Tick',
    category: 'UI',
    description: 'Subtle crisp mechanical micro-switch snick for cycling cars, levels, and menu items',
    loop: false,
    variantCount: 1,
    defaultGain: 0.52,
    pitchJitter: 0.035,
    trimStartSec: 0.048,
  },
  'ui-confirm': {
    id: 'ui-confirm',
    label: 'UI Confirm',
    category: 'UI',
    description: 'Snappy cheerful two-note arcade confirmation pop for selecting Race, Car, or Level',
    loop: false,
    variantCount: 1,
    defaultGain: 0.42,
    pitchJitter: 0,
  },
  'ui-back': {
    id: 'ui-back',
    label: 'UI Back',
    category: 'UI',
    description: 'Soft muted woody tap for returning to the menu',
    loop: false,
    variantCount: 1,
    defaultGain: 0.65,
    pitchJitter: 0.02,
  },
};

/** Returns all MP3 filenames for `id` (e.g. `["wall-bump.mp3", "wall-bump-2.mp3", "wall-bump-3.mp3"]`). */
export function getSfxVariantFilenames(id: SfxId): string[] {
  const count = SFX_CATALOG[id].variantCount;
  const files: string[] = [`${id}.mp3`];
  for (let i = 2; i <= count; i++) {
    files.push(`${id}-${i}.mp3`);
  }
  return files;
}

/**
 * Picks a random variant index in `[0, count)` avoiding immediate repetition
 * of `lastIndex` whenever `count >= 2`.
 */
export function pickNextVariantIndex(
  count: number,
  lastIndex: number | undefined,
  rand: () => number = Math.random,
): number {
  if (count <= 1) return 0;
  if (lastIndex !== undefined && lastIndex >= 0 && lastIndex < count) {
    const pick = Math.floor(rand() * (count - 1));
    return pick >= lastIndex ? pick + 1 : pick;
  }
  return Math.floor(rand() * count);
}
