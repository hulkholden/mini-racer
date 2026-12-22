import * as THREE from 'three';
import {
  assetRegistry,
  GroundColliderSampler,
  pushTransformedCollider,
  type AssetRegistry,
  type PropColliderKind,
  type TriangleColliderSink,
} from '../assets/meshAssetLoader';
import type { DeskPropAssetRef } from '../assets/propCatalog';
import type { TrackPropAssetStats } from './trackTypes';

export type { DeskPropAssetRef, PropColliderKind };

export interface ColliderSink extends TriangleColliderSink {
  pushQuad(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ): void;
}

export interface DeskPropPlacement {
  readonly id: string;
  readonly assetRef: DeskPropAssetRef;
  readonly x: number;
  readonly z: number;
  /** Rotation in radians in the XZ plane (positive turns local +X toward +Z). */
  readonly angle: number;
  readonly scale?: number;
  readonly label?: string;
  readonly tint?: string;
}

export interface BuiltDeskProps {
  group: THREE.Group;
  placements: readonly DeskPropPlacement[];
  sampleHeight: (x: number, z: number) => number;
  stats: TrackPropAssetStats;
}

/**
 * Curated prop placements across Desk 1 and Desk 2.
 * All solid/bump props stay cleanly outside the chalk outlines while adding rich
 * school-desk silhouettes and preventing unintended cross-desk corner cutting.
 *
 * Visual meshes and low-poly physics colliders are authored separately in
 * `models/props/*.sculta` and loaded from the packed `desk-props.bin` bundle.
 */
export const DESK_RUN_PROP_PLACEMENTS: readonly DeskPropPlacement[] = [
  // --- DESK 1 FINAL HAIRPIN BLOCKER (realistic-scale tin pencil box blocking shortcut to finish) ---
  {
    id: 'desk1_hairpin_pencil_case',
    assetRef: 'prop/pencil-case',
    x: -68.2,
    z: 20.2,
    angle: 0.25,
    label: 'PENCIL BOX',
    tint: '#567ea8',
  },

  // --- DESK 1 CURVE INSIDE-APEX BLOCKERS (prevents cutting NW corner, Chicane #1 & Chicane #2) ---
  {
    id: 'desk1_pencil_cup_nw_inside',
    assetRef: 'prop/pencil-cup',
    x: -67.6,
    z: -28.6,
    angle: 0.25,
    label: 'CUP',
  },
  {
    id: 'desk1_sticky_notes_chicane1_north',
    assetRef: 'prop/sticky-notes',
    x: -46.4,
    z: -40.2,
    angle: 0.08,
    label: 'STICKY',
  },
  {
    id: 'desk1_card_box_chicane1_exit',
    assetRef: 'prop/card-box',
    x: -29.5,
    z: -24.5,
    angle: -0.18,
    label: 'CARDS',
    tint: '#d9a45b',
  },
  {
    id: 'desk1_highlighter_chicane2_tip',
    assetRef: 'prop/highlighter',
    x: -52.2,
    z: 32.8,
    angle: Math.PI * 0.5,
    label: 'MARKER',
    tint: '#ff8fab',
  },
  {
    id: 'desk1_textbook_chicane2_south',
    assetRef: 'prop/textbook',
    x: -52.2,
    z: 43.6,
    angle: 0.02,
    label: 'GEOGRAPHY',
    tint: '#7ba39c',
  },
  {
    id: 'desk1_highlighter_chicane2_entry',
    assetRef: 'prop/highlighter',
    x: -33.2,
    z: 22.4,
    angle: -0.5,
    label: 'MARKER',
    tint: '#6ee7b7',
  },

  // --- DESK 1 CENTRAL STUDY STATION (between Chicane #1 and Chicane #2) ---
  {
    id: 'desk1_textbook_stack_center',
    assetRef: 'prop/textbook-stack',
    x: -36.5,
    z: -7.5,
    angle: 0.1,
    label: 'BOOKS',
    tint: '#7ea2c9',
  },
  {
    id: 'desk1_spiral_notebook_center',
    assetRef: 'prop/spiral-notebook',
    x: -18.0,
    z: 9.5,
    angle: -0.14,
    label: 'NOTES',
  },
  {
    id: 'desk1_calculator_center',
    assetRef: 'prop/calculator',
    x: -36.5,
    z: 10.0,
    angle: Math.PI * 0.5 - 0.14,
    label: 'CALC',
  },
  {
    id: 'desk1_set_square_center',
    assetRef: 'prop/set-square',
    x: -51.5,
    z: 5.0,
    angle: 0.42,
    label: 'SET SQ',
  },
  {
    id: 'desk1_sharpener_center',
    assetRef: 'prop/pencil-sharpener',
    x: -18.5,
    z: -11.5,
    angle: 0.35,
    label: 'SHARP',
  },
  {
    id: 'desk1_shavings_center',
    assetRef: 'prop/pencil-shavings',
    x: -17.5,
    z: -8.2,
    angle: 0.2,
  },
  {
    id: 'desk1_eraser_center',
    assetRef: 'prop/eraser',
    x: -24.0,
    z: -14.5,
    angle: -0.35,
  },
  {
    id: 'desk1_pencil_west',
    assetRef: 'prop/pencil',
    x: -61.5,
    z: -9.5,
    angle: -1.15,
    label: 'PENCIL',
  },
  {
    id: 'desk1_highlighter_north',
    assetRef: 'prop/highlighter',
    x: -51.5,
    z: -14.5,
    angle: 0.12,
    label: 'MARKER',
    tint: '#e9ef6b',
  },

  // --- DESK 1 OUTER EDGES & CORNERS ---
  {
    id: 'desk1_glue_stick_nw',
    assetRef: 'prop/glue-stick',
    x: -86.5,
    z: -43.5,
    angle: 0.0,
    label: 'GLUE',
  },
  {
    id: 'desk1_compass_bridge_approach',
    assetRef: 'prop/compass',
    x: -27.5,
    z: -45.5,
    angle: 0.1,
    label: 'COMPASS',
  },
  {
    id: 'desk1_sticky_notes_sw',
    assetRef: 'prop/sticky-notes',
    x: -86.0,
    z: 44.2,
    angle: -0.18,
    label: 'STICKY',
  },
  {
    id: 'desk1_pen_landing_south',
    assetRef: 'prop/pen',
    x: -22.0,
    z: 45.8,
    angle: -0.05,
    label: 'PEN',
    tint: '#cf6464',
  },

  // --- DESK 2 ISLANDS (hard inside blockers across Hairpin #1, #2, and #3!) ---
  {
    id: 'desk2_protractor_nw',
    assetRef: 'prop/protractor',
    x: 20.5,
    z: -26.2,
    angle: 0.08,
    label: 'PROTR',
  },
  {
    id: 'desk2_pen_nw',
    assetRef: 'prop/pen',
    x: 32.5,
    z: -25.4,
    angle: -0.08,
    label: 'PEN',
    tint: '#4a9e7a',
  },
  {
    id: 'desk2_card_box_mid_north',
    assetRef: 'prop/card-box',
    x: 45.5,
    z: -25.0,
    angle: 0.05,
    label: 'CARDS',
    tint: '#c9a66b',
  },
  {
    id: 'desk2_textbook_hairpin1_inside',
    assetRef: 'prop/textbook',
    x: 61.5,
    z: -24.8,
    angle: -0.04,
    label: 'BOOK',
    tint: '#8cb88a',
  },
  {
    id: 'desk2_stapler_hairpin_inside',
    assetRef: 'prop/stapler',
    x: 27.6,
    z: -1.0,
    angle: 0.03,
    label: 'STAPLER',
    tint: '#c84b44',
  },
  {
    id: 'desk2_pencil_switchback_island',
    assetRef: 'prop/pencil',
    x: 43.0,
    z: -1.0,
    angle: 0.05,
    label: 'PENCIL',
  },
  {
    id: 'desk2_sharpener_switchback_island',
    assetRef: 'prop/pencil-sharpener',
    x: 61.5,
    z: -1.2,
    angle: -0.45,
    label: 'SHARP',
  },
  {
    id: 'desk2_shavings_switchback_island',
    assetRef: 'prop/pencil-shavings',
    x: 59.0,
    z: 1.0,
    angle: 2.2,
  },
  {
    id: 'desk2_set_square_mid_south',
    assetRef: 'prop/set-square',
    x: 18.5,
    z: 24.4,
    angle: -0.18,
    label: 'SET SQ',
  },
  {
    id: 'desk2_tape_dispenser_mid_south',
    assetRef: 'prop/tape-dispenser',
    x: 34.5,
    z: 23.6,
    angle: 0.1,
    label: 'TAPE',
  },
  {
    id: 'desk2_calculator_mid_south',
    assetRef: 'prop/calculator',
    x: 47.0,
    z: 23.2,
    angle: Math.PI * 0.5 - 0.06,
    label: 'CALC',
  },
  {
    id: 'desk2_textbook_hairpin3_inside',
    assetRef: 'prop/textbook',
    x: 63.2,
    z: 22.6,
    angle: 0.04,
    label: 'HISTORY',
    tint: '#b8766e',
  },

  // --- DESK 2 OUTER CORNERS & EDGES ---
  {
    id: 'desk2_sticky_notes_ne',
    assetRef: 'prop/sticky-notes',
    x: 86.2,
    z: -44.0,
    angle: 0.2,
    label: 'STICKY',
  },
  {
    id: 'desk2_pencil_east_edge',
    assetRef: 'prop/pencil',
    x: 87.8,
    z: -1.0,
    angle: Math.PI * 0.5 + 0.04,
    label: 'PENCIL',
  },
  {
    id: 'desk2_glue_stick_se',
    assetRef: 'prop/glue-stick',
    x: 86.4,
    z: 44.0,
    angle: 0.0,
    label: 'GLUE',
  },
  {
    id: 'desk2_pen_jump_south',
    assetRef: 'prop/pen',
    x: 65.0,
    z: 45.8,
    angle: 0.05,
    label: 'PEN',
    tint: '#5d84c9',
  },
  {
    id: 'desk2_mini_eraser_sw',
    assetRef: 'prop/mini-eraser',
    x: 24.5,
    z: 45.8,
    angle: -0.14,
    label: 'ERASER',
  },
];

/**
 * Instantiates all school-desk props from preloaded Sculta-authored dual-mesh assets:
 * - Visual meshes share GPU `BufferGeometry` & `Material` templates across instances
 * - Dedicated low-poly `collider/wall` and `collider/ground` meshes bake directly into Rapier
 * - Ground-bump colliders automatically register into a generic triangle height sampler
 */
export function buildDeskProps(
  placements: readonly DeskPropPlacement[],
  groundCollider: ColliderSink,
  wallCollider: ColliderSink,
  registry: AssetRegistry = assetRegistry,
): BuiltDeskProps {
  const root = new THREE.Group();
  root.name = 'desk_props';
  const groundSampler = new GroundColliderSampler();
  const uniqueAssets = new Set<string>();

  let visualTriangles = 0;
  let wallColliderTriangles = 0;
  let groundColliderTriangles = 0;

  for (const p of placements) {
    const scale = p.scale ?? 1;
    const rotY = -p.angle;
    const template = registry.getOrThrow(p.assetRef);
    uniqueAssets.add(p.assetRef);

    const visualInstance = registry.instantiateVisual(template, {
      name: p.id,
      x: p.x,
      y: 0,
      z: p.z,
      rotY,
      scale,
      tint: p.tint,
      userData: {
        propId: p.id,
        assetRef: p.assetRef,
        colliderKind: template.colliderKind,
        label: p.label,
      },
    });
    root.add(visualInstance);

    if (template.wallCollider) {
      pushTransformedCollider(template.wallCollider, wallCollider, p.x, 0, p.z, rotY, scale);
    }
    if (template.groundCollider) {
      pushTransformedCollider(template.groundCollider, groundCollider, p.x, 0, p.z, rotY, scale);
      groundSampler.addTransformedCollider(template.groundCollider, p.x, 0, p.z, rotY, scale);
    }

    visualTriangles += template.stats.visualTriangles;
    wallColliderTriangles += template.stats.wallColliderTriangles;
    groundColliderTriangles += template.stats.groundColliderTriangles;
  }

  return {
    group: root,
    placements,
    sampleHeight: (x: number, z: number) => groundSampler.sampleHeight(x, z),
    stats: {
      propCount: placements.length,
      uniqueAssets: uniqueAssets.size,
      visualTriangles,
      wallColliderTriangles,
      groundColliderTriangles,
    },
  };
}
