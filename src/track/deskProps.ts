import * as THREE from 'three';

export interface ColliderSink {
  pushTriangle(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
  ): void;
  pushQuad(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ): void;
}

/**
 * Canonical logical asset keys for every blocked-out school-desk prop.
 * Future visual art passes can swap any whitebox placeholder by matching `assetRef`
 * on each child group's `userData.assetRef` without touching placement or colliders.
 */
export type DeskPropAssetRef =
  | 'prop/textbook'
  | 'prop/textbook-stack'
  | 'prop/spiral-notebook'
  | 'prop/calculator'
  | 'prop/set-square'
  | 'prop/protractor'
  | 'prop/compass'
  | 'prop/pencil'
  | 'prop/pen'
  | 'prop/highlighter'
  | 'prop/pencil-sharpener'
  | 'prop/pencil-shavings'
  | 'prop/pencil-case'
  | 'prop/pencil-cup'
  | 'prop/geometry-tin'
  | 'prop/card-box'
  | 'prop/eraser'
  | 'prop/mini-eraser'
  | 'prop/stapler'
  | 'prop/tape-dispenser'
  | 'prop/glue-stick'
  | 'prop/sticky-notes';

export type PropColliderKind = 'wall' | 'ground-bump' | 'none';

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
}

interface GroundBumpBox {
  cx: number;
  cz: number;
  angle: number;
  halfLen: number;
  halfW: number;
  halfTop: number;
  height: number;
}

/**
 * Generates a crisp whitebox checkerboard + stencil-label texture so every blocked-out
 * prop reads clearly as its school-desk archetype while displaying its internal asset tag.
 */
function createWhiteboxLabelTexture(
  label: string,
  baseHex: string,
  checkHex: string,
  inkHex = '#1f2633',
  detailMode: 'grid' | 'calculator' | 'notebook' | 'notes' = 'grid',
): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);

  // Subtle whitebox checkerboard cells
  const cells = 8;
  const step = w / cells;
  ctx.fillStyle = checkHex;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      if ((x + y) % 2 === 0) {
        ctx.fillRect(x * step, y * step, step, step);
      }
    }
  }

  if (detailMode === 'calculator') {
    // Blocked-out LCD screen at top + keypad button matrix below
    ctx.fillStyle = '#8fa88b';
    ctx.fillRect(28, 22, w - 56, 54);
    ctx.strokeStyle = inkHex;
    ctx.lineWidth = 4;
    ctx.strokeRect(28, 22, w - 56, 54);

    ctx.fillStyle = '#2d3544';
    const cols = 4;
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const bx = 30 + c * 50;
        const by = 96 + r * 34;
        ctx.fillStyle = r === 0 && c === 3 ? '#d96b52' : '#2d3544';
        ctx.fillRect(bx, by, 38, 24);
      }
    }
  } else if (detailMode === 'notebook') {
    // Ruled whitebox lines + red margin stripe
    ctx.strokeStyle = 'rgba(70, 110, 175, 0.35)';
    ctx.lineWidth = 2;
    for (let y = 32; y < h - 16; y += 22) {
      ctx.beginPath();
      ctx.moveTo(16, y);
      ctx.lineTo(w - 16, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(220, 75, 75, 0.5)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(46, 0);
    ctx.lineTo(46, h);
    ctx.stroke();
  } else if (detailMode === 'notes') {
    // Sticky note top glue band
    ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.fillRect(0, 0, w, 32);
  }

  // Crisp border frame
  ctx.strokeStyle = inkHex;
  ctx.globalAlpha = 0.32;
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  // Clean stencil label in center (lowered slightly on calculator to clear LCD)
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = inkHex;
  ctx.font = 'bold 30px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const labelY = detailMode === 'calculator' ? 50 : h * 0.5;
  ctx.fillText(label, w * 0.5, labelY);
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function toWorldXZ(
  cx: number,
  cz: number,
  angle: number,
  lx: number,
  lz: number,
): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [cx + lx * c - lz * s, cz + lx * s + lz * c];
}

/** Pushes a vertical wall collider ring (local CCW polygon in XZ -> outward normals). */
function pushWallPolygon(
  wallCollider: ColliderSink,
  cx: number,
  cz: number,
  angle: number,
  ringLocalCCW: ReadonlyArray<[number, number]>,
  yBot = -0.5,
  yTop = 2.8,
): void {
  const n = ringLocalCCW.length;
  for (let i = 0; i < n; i++) {
    const a = ringLocalCCW[i]!;
    const b = ringLocalCCW[(i + 1) % n]!;
    const [ax, az] = toWorldXZ(cx, cz, angle, a[0], a[1]);
    const [bx, bz] = toWorldXZ(cx, cz, angle, b[0], b[1]);
    wallCollider.pushQuad([ax, yBot, az], [bx, yBot, bz], [bx, yTop, bz], [ax, yTop, az]);
  }
}

function makeChamferedRectRing(hx: number, hz: number, chamfer: number): Array<[number, number]> {
  const ch = Math.min(chamfer, hx * 0.4, hz * 0.4);
  return [
    [-hx + ch, -hz],
    [-hx, -hz + ch],
    [-hx, hz - ch],
    [-hx + ch, hz],
    [hx - ch, hz],
    [hx, hz - ch],
    [hx, -hz + ch],
    [hx - ch, -hz],
  ];
}

function makeCircleRing(radius: number, segs = 12): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  // CCW in XZ when viewed from +Y: angle decreases from 0 -> -2*PI? Check:
  // (r, 0) -> (0, -r) is clockwise; (r, 0) -> (0, +r) is CCW? Wait:
  // (-hx, -hz) -> (-hx, +hz) -> (+hx, +hz) -> (+hx, -hz) goes:
  // angle -135 -> +135 -> +45 -> -45 (Wait: atan2(+hz, -hx) = +135, atan2(+hz, +hx) = +45, atan2(-hz, +hx) = -45)
  // That means angle DECREASES from +PI down to -PI!
  // Verify: p0=(0, +r) -> p1=(+r, 0): seg=(+r, 0, -r), seg x (0,1,0) = (+r, 0, +r) -> OUTWARD (+X, +Z)!
  for (let i = 0; i < segs; i++) {
    const a = -(i / segs) * Math.PI * 2;
    pts.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return pts;
}

/** Pushes a low-profile beveled bar into groundCollider (snag-free bump for pencils/pens). */
function pushBeveledBarGround(
  groundCollider: ColliderSink,
  bumpRegistry: GroundBumpBox[],
  cx: number,
  cz: number,
  angle: number,
  length: number,
  totalWidth: number,
  topWidth: number,
  height: number,
): void {
  const halfLen = length * 0.5;
  const halfW = totalWidth * 0.5;
  const halfTop = topWidth * 0.5;
  const zStations = [-halfW, -halfTop, halfTop, halfW];
  const yStations = [0, height, height, 0];

  const worldPt = (lx: number, y: number, lz: number): [number, number, number] => {
    const [wx, wz] = toWorldXZ(cx, cz, angle, lx, lz);
    return [wx, y, wz];
  };

  for (let k = 0; k < 3; k++) {
    const p0 = worldPt(-halfLen, yStations[k]!, zStations[k]!);
    const p1 = worldPt(halfLen, yStations[k]!, zStations[k]!);
    const p2 = worldPt(-halfLen, yStations[k + 1]!, zStations[k + 1]!);
    const p3 = worldPt(halfLen, yStations[k + 1]!, zStations[k + 1]!);
    groundCollider.pushQuad(p0, p2, p3, p1);
  }

  bumpRegistry.push({ cx, cz, angle, halfLen, halfW, halfTop, height });
}

/** Pushes a low-profile beveled convex polygon into groundCollider (set square / protractor). */
function pushBeveledPolygonGround(
  groundCollider: ColliderSink,
  cx: number,
  cz: number,
  angle: number,
  outerRingCCW: ReadonlyArray<[number, number]>,
  insetScale: number,
  height: number,
): void {
  const n = outerRingCCW.length;
  let midX = 0;
  let midZ = 0;
  for (const [x, z] of outerRingCCW) {
    midX += x;
    midZ += z;
  }
  midX /= n;
  midZ /= n;

  const innerRing: Array<[number, number]> = outerRingCCW.map(([x, z]) => [
    midX + (x - midX) * insetScale,
    midZ + (z - midZ) * insetScale,
  ]);

  const toW = (p: [number, number], y: number): [number, number, number] => {
    const [wx, wz] = toWorldXZ(cx, cz, angle, p[0], p[1]);
    return [wx, y, wz];
  };

  const centerW = toW([midX, midZ], height);
  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n;
    const o0 = toW(outerRingCCW[i]!, 0);
    const o1 = toW(outerRingCCW[iNext]!, 0);
    const in0 = toW(innerRing[i]!, height);
    const in1 = toW(innerRing[iNext]!, height);
    // Bevel side quad (+Y and outward normal)
    groundCollider.pushQuad(o0, o1, in1, in0);
    // Top cap triangle (+Y upward)
    groundCollider.pushTriangle(centerW, in0, in1);
  }
}

function makeLabeledBox(
  w: number,
  h: number,
  d: number,
  topMat: THREE.Material,
  sideMat: THREE.Material,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  // BoxGeometry material groups: +X, -X, +Y (top), -Y, +Z, -Z
  const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Curated whitebox prop placements across Desk 1 and Desk 2.
 * All solid/bump props stay cleanly outside the chalk outlines while adding rich
 * school-desk silhouettes and preventing unintended cross-desk corner cutting.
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
 * Instantiates all whitebox school-desk props with low-poly physics colliders
 * (wall or ground-bump) and named Three.js groups tagged with `userData.assetRef`
 * for effortless drop-in mesh replacement in a later art pass.
 */
export function buildDeskProps(
  placements: readonly DeskPropPlacement[],
  groundCollider: ColliderSink,
  wallCollider: ColliderSink,
): BuiltDeskProps {
  const root = new THREE.Group();
  root.name = 'desk_props';
  const bumpBoxes: GroundBumpBox[] = [];

  for (const p of placements) {
    const s = p.scale ?? 1;
    const item = new THREE.Group();
    item.name = p.id;
    item.position.set(p.x, 0, p.z);
    item.rotation.y = -p.angle;

    let colliderKind: PropColliderKind = 'wall';

    switch (p.assetRef) {
      // Unified real-world tabletop scale: ~1 cm real-world = 0.75 world meters
      // (matching the 2.34m Micro Machines car ≈ 3.1cm toy car and 19m bridge rulers ≈ 25cm rulers)
      case 'prop/textbook': {
        // Standard hardcover textbook (~20.5 x 13.4 x 2.9 cm)
        const w = 15.4 * s;
        const d = 10.0 * s;
        const h = 2.2 * s;
        const coverCol = p.tint ?? '#8cb88a';
        const topTex = createWhiteboxLabelTexture(p.label ?? 'BOOK', coverCol, '#dce7dc', '#1e2721');
        const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.72 });
        const pageMat = new THREE.MeshStandardMaterial({ color: '#ece8dc', roughness: 0.85 });
        const spineMat = new THREE.MeshStandardMaterial({ color: coverCol, roughness: 0.7 });

        const mesh = makeLabeledBox(w, h, d, topMat, pageMat);
        mesh.position.y = h * 0.5;
        const spine = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, h + 0.06, 0.6), spineMat);
        spine.position.set(0, h * 0.5, -d * 0.5 + 0.24);
        spine.castShadow = true;
        item.add(mesh, spine);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.45));
        break;
      }

      case 'prop/textbook-stack': {
        // Two stacked hardcover textbooks (~22 x 15 x 4.8 cm total)
        const w = 16.4 * s;
        const d = 11.4 * s;
        const h1 = 1.9 * s;
        const h2 = 1.65 * s;
        const col1 = p.tint ?? '#7ea2c9';
        const col2 = '#d4956a';
        const topTex1 = createWhiteboxLabelTexture('BOOK 1', col1, '#cbd8e8', '#1b2430');
        const topTex2 = createWhiteboxLabelTexture(p.label ?? 'BOOKS', col2, '#e8c4aa', '#2c1e16');
        const pageMat = new THREE.MeshStandardMaterial({ color: '#ede9de', roughness: 0.85 });

        const book1 = makeLabeledBox(
          w,
          h1,
          d,
          new THREE.MeshStandardMaterial({ map: topTex1, roughness: 0.72 }),
          pageMat,
        );
        book1.position.y = h1 * 0.5;

        const book2 = makeLabeledBox(
          w * 0.86,
          h2,
          d * 0.86,
          new THREE.MeshStandardMaterial({ map: topTex2, roughness: 0.72 }),
          pageMat,
        );
        book2.position.set(0.3, h1 + h2 * 0.5, -0.2);
        book2.rotation.y = 0.14;
        item.add(book1, book2);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.5));
        break;
      }

      case 'prop/spiral-notebook': {
        // Full-size B5/A4 school spiral notepad (~20.5 x 15.2 x 1.8 cm)
        const w = 15.4 * s;
        const d = 11.4 * s;
        const h = 1.35 * s;
        const topTex = createWhiteboxLabelTexture(
          p.label ?? 'NOTES',
          '#f2f4f8',
          '#e3e7f0',
          '#232b3b',
          'notebook',
        );
        const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.78 });
        const sideMat = new THREE.MeshStandardMaterial({ color: '#d2d8e2', roughness: 0.82 });
        const wireMat = new THREE.MeshStandardMaterial({ color: '#2b3240', roughness: 0.4, metalness: 0.5 });

        const pad = makeLabeledBox(w, h, d, topMat, sideMat);
        pad.position.y = h * 0.5;
        item.add(pad);

        // Whitebox spiral binding rings along the top spine
        const spiral = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, w * 0.94, 10), wireMat);
        spiral.rotation.z = Math.PI * 0.5;
        spiral.position.set(0, h * 0.78, -d * 0.5 - 0.14);
        spiral.castShadow = true;
        item.add(spiral);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.52, 0.45));
        break;
      }

      case 'prop/calculator': {
        // Standard scientific calculator (~14.5 x 8.0 x 1.7 cm -> 1.8:1 aspect)
        const w = 6.0 * s;
        const d = 10.8 * s;
        const h = 1.25 * s;
        const topTex = createWhiteboxLabelTexture(
          p.label ?? 'CALC',
          '#454e5e',
          '#3c4454',
          '#e8edf5',
          'calculator',
        );
        const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.58, metalness: 0.12 });
        const sideMat = new THREE.MeshStandardMaterial({ color: '#2e3542', roughness: 0.65 });

        const body = makeLabeledBox(w, h, d, topMat, sideMat);
        body.position.y = h * 0.5;
        item.add(body);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.45));
        break;
      }

      case 'prop/set-square': {
        // Drafting 30-60-90 triangle (~15 x 10 x 0.35 cm)
        colliderKind = 'ground-bump';
        const legA = 11.2 * s;
        const legB = 7.4 * s;
        const h = 0.26 * s;
        // Right triangle centered near origin (CCW in XZ)
        const triCCW: Array<[number, number]> = [
          [-legA * 0.35, -legB * 0.35],
          [-legA * 0.35, legB * 0.65],
          [legA * 0.65, -legB * 0.35],
        ];

        const shape = new THREE.Shape();
        shape.moveTo(triCCW[0]![0], -triCCW[0]![1]);
        shape.lineTo(triCCW[2]![0], -triCCW[2]![1]);
        shape.lineTo(triCCW[1]![0], -triCCW[1]![1]);
        shape.closePath();

        const hole = new THREE.Path();
        hole.moveTo(-legA * 0.17, legB * 0.17);
        hole.lineTo(legA * 0.26, legB * 0.17);
        hole.lineTo(-legA * 0.17, -legB * 0.28);
        hole.closePath();
        shape.holes.push(hole);

        const geo = new THREE.ExtrudeGeometry(shape, {
          depth: h - 0.08,
          bevelEnabled: true,
          bevelThickness: 0.06,
          bevelSize: 0.14,
          bevelSegments: 1,
        });
        geo.rotateX(-Math.PI / 2);
        geo.translate(0, 0.06, 0);

        const mat = new THREE.MeshStandardMaterial({
          color: '#cfe4f5',
          transparent: true,
          opacity: 0.86,
          roughness: 0.38,
          metalness: 0.08,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        item.add(mesh);

        pushBeveledPolygonGround(groundCollider, p.x, p.z, p.angle, triCCW, 0.84, h);
        break;
      }

      case 'prop/protractor': {
        // Semicircular school protractor (~11.5 cm diameter -> r = 4.3m)
        colliderKind = 'ground-bump';
        const r = 4.3 * s;
        const h = 0.24 * s;
        const arcSegs = 12;

        const shape = new THREE.Shape();
        shape.moveTo(-r, 0);
        for (let i = 0; i <= arcSegs; i++) {
          const theta = Math.PI - (i / arcSegs) * Math.PI;
          shape.lineTo(Math.cos(theta) * r, Math.sin(theta) * r);
        }
        shape.closePath();

        const rIn = r * 0.56;
        const hole = new THREE.Path();
        hole.moveTo(-rIn, 0.5);
        for (let i = 0; i <= 10; i++) {
          const theta = Math.PI - (i / 10) * Math.PI;
          hole.lineTo(Math.cos(theta) * rIn, Math.max(0.5, Math.sin(theta) * rIn));
        }
        hole.closePath();
        shape.holes.push(hole);

        const geo = new THREE.ExtrudeGeometry(shape, {
          depth: h - 0.08,
          bevelEnabled: true,
          bevelThickness: 0.06,
          bevelSize: 0.12,
          bevelSegments: 1,
        });
        geo.rotateX(-Math.PI / 2);
        geo.translate(0, 0.06, r * 0.35);

        const mat = new THREE.MeshStandardMaterial({
          color: '#d8eef2',
          transparent: true,
          opacity: 0.84,
          roughness: 0.35,
          metalness: 0.1,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        item.add(mesh);

        const semiCCW: Array<[number, number]> = [];
        for (let i = 0; i <= 8; i++) {
          const theta = (i / 8) * Math.PI;
          semiCCW.push([Math.cos(theta) * r, -Math.sin(theta) * r + r * 0.35]);
        }
        pushBeveledPolygonGround(groundCollider, p.x, p.z, p.angle, semiCCW, 0.86, h);
        break;
      }

      case 'prop/compass': {
        // Drafting compass (~12.8 cm long)
        colliderKind = 'ground-bump';
        const len = 9.6 * s;
        const spread = 2.0 * s;
        const h = 0.26 * s;
        const metalMat = new THREE.MeshStandardMaterial({
          color: '#b8c3d1',
          roughness: 0.38,
          metalness: 0.65,
        });
        const gripMat = new THREE.MeshStandardMaterial({
          color: '#344154',
          roughness: 0.55,
        });

        const legGeo = new THREE.BoxGeometry(len, h, 0.48);
        const leg1 = new THREE.Mesh(legGeo, metalMat);
        leg1.position.set(0, h * 0.5, -spread * 0.36);
        leg1.rotation.y = 0.16;
        leg1.castShadow = true;
        const leg2 = new THREE.Mesh(legGeo, metalMat);
        leg2.position.set(0, h * 0.5, spread * 0.36);
        leg2.rotation.y = -0.16;
        leg2.castShadow = true;
        const head = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, h + 0.18, 10), gripMat);
        head.position.set(-len * 0.48, (h + 0.18) * 0.5, 0);
        head.castShadow = true;
        item.add(leg1, leg2, head);

        pushBeveledBarGround(groundCollider, bumpBoxes, p.x, p.z, p.angle, len, 2.0 * s, 0.8 * s, h);
        break;
      }

      case 'prop/pencil': {
        // Standard #2 hexagonal pencil (~17.5 cm long x 0.7 cm dia)
        colliderKind = 'ground-bump';
        const len = 13.2 * s;
        const w = 1.2 * s;
        const h = 0.32 * s;
        const bodyLen = len * 0.76;
        const tipLen = len * 0.14;
        const eraserLen = len * 0.1;

        const yellowMat = new THREE.MeshStandardMaterial({ color: '#f2c144', roughness: 0.62 });
        const woodMat = new THREE.MeshStandardMaterial({ color: '#dfc196', roughness: 0.78 });
        const leadMat = new THREE.MeshStandardMaterial({ color: '#24272e', roughness: 0.5 });
        const ferruleMat = new THREE.MeshStandardMaterial({
          color: '#c2c8d1',
          roughness: 0.35,
          metalness: 0.65,
        });
        const pinkMat = new THREE.MeshStandardMaterial({ color: '#e3818b', roughness: 0.85 });

        const r = 0.24 * s;
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(r, r, bodyLen, 6), yellowMat);
        shaft.rotation.z = Math.PI * 0.5;
        shaft.position.set(0, r, 0);
        shaft.castShadow = true;
        shaft.receiveShadow = true;

        const cone = new THREE.Mesh(new THREE.ConeGeometry(r, tipLen, 6), woodMat);
        cone.rotation.z = -Math.PI * 0.5;
        cone.position.set(bodyLen * 0.5 + tipLen * 0.5, r, 0);
        cone.castShadow = true;

        const lead = new THREE.Mesh(new THREE.ConeGeometry(r * 0.32, tipLen * 0.35, 6), leadMat);
        lead.rotation.z = -Math.PI * 0.5;
        lead.position.set(bodyLen * 0.5 + tipLen * 0.86, r, 0);

        const ferrule = new THREE.Mesh(
          new THREE.CylinderGeometry(r * 1.03, r * 1.03, eraserLen * 0.45, 8),
          ferruleMat,
        );
        ferrule.rotation.z = Math.PI * 0.5;
        ferrule.position.set(-bodyLen * 0.5 - eraserLen * 0.22, r, 0);

        const endEraser = new THREE.Mesh(
          new THREE.CylinderGeometry(r * 0.98, r * 0.98, eraserLen * 0.65, 8),
          pinkMat,
        );
        endEraser.rotation.z = Math.PI * 0.5;
        endEraser.position.set(-bodyLen * 0.5 - eraserLen * 0.75, r, 0);

        item.add(shaft, cone, lead, ferrule, endEraser);
        pushBeveledBarGround(groundCollider, bumpBoxes, p.x, p.z, p.angle, len, w, w * 0.42, h);
        break;
      }

      case 'prop/pen': {
        // Ballpoint click pen (~14.8 cm long x 0.9 cm dia)
        colliderKind = 'ground-bump';
        const len = 11.2 * s;
        const w = 1.15 * s;
        const h = 0.3 * s;
        const r = 0.22 * s;
        const bodyCol = p.tint ?? '#5d84c9';

        const barrelMat = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.45, metalness: 0.1 });
        const gripMat = new THREE.MeshStandardMaterial({ color: '#262c38', roughness: 0.72 });
        const metalMat = new THREE.MeshStandardMaterial({ color: '#cfd6e0', roughness: 0.3, metalness: 0.7 });

        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len * 0.74, 8), barrelMat);
        barrel.rotation.z = Math.PI * 0.5;
        barrel.position.set(-len * 0.04, r, 0);
        barrel.castShadow = true;

        const tip = new THREE.Mesh(new THREE.ConeGeometry(r, len * 0.16, 8), metalMat);
        tip.rotation.z = -Math.PI * 0.5;
        tip.position.set(len * 0.41, r, 0);

        const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.75, r * 0.85, len * 0.1, 8), gripMat);
        cap.rotation.z = Math.PI * 0.5;
        cap.position.set(-len * 0.45, r, 0);

        const clip = new THREE.Mesh(new THREE.BoxGeometry(len * 0.28, 0.08, 0.18), metalMat);
        clip.position.set(-len * 0.22, r * 2 + 0.04, 0);

        item.add(barrel, tip, cap, clip);
        pushBeveledBarGround(groundCollider, bumpBoxes, p.x, p.z, p.angle, len, w, w * 0.42, h);
        break;
      }

      case 'prop/highlighter': {
        // Broad chisel-tip highlighter (~12 x 2.6 x 1.7 cm)
        const w = 9.0 * s;
        const d = 1.95 * s;
        const h = 1.25 * s;
        const col = p.tint ?? '#e9ef6b';
        const topTex = createWhiteboxLabelTexture(p.label ?? 'MARKER', col, '#d6dc58', '#23261a');
        const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.52 });
        const sideMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 });
        const capMat = new THREE.MeshStandardMaterial({ color: '#2a2f3a', roughness: 0.62 });

        const body = makeLabeledBox(w * 0.72, h, d, topMat, sideMat);
        body.position.set(-w * 0.14, h * 0.5, 0);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.28, h * 1.04, d * 1.04), capMat);
        cap.position.set(w * 0.36, h * 0.52, 0);
        cap.castShadow = true;
        item.add(body, cap);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.3));
        break;
      }

      case 'prop/pencil-sharpener': {
        // Compact metal canister sharpener (~4.8 x 3.4 x 2.6 cm)
        const w = 3.6 * s;
        const d = 2.6 * s;
        const h = 1.95 * s;
        const topTex = createWhiteboxLabelTexture(p.label ?? 'SHARP', '#9aa6b8', '#8895a8', '#1f2530');
        const topMat = new THREE.MeshStandardMaterial({
          map: topTex,
          roughness: 0.42,
          metalness: 0.55,
        });
        const sideMat = new THREE.MeshStandardMaterial({
          color: '#7c8899',
          roughness: 0.45,
          metalness: 0.58,
        });
        const holeMat = new THREE.MeshStandardMaterial({ color: '#1b1f27', roughness: 0.85 });

        const block = makeLabeledBox(w, h, d, topMat, sideMat);
        block.position.y = h * 0.5;
        const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.12, 12), holeMat);
        hole.rotation.z = Math.PI * 0.5;
        hole.position.set(w * 0.5 + 0.02, h * 0.52, 0);
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.55, 0.06, 0.42),
          new THREE.MeshStandardMaterial({ color: '#dce4ef', metalness: 0.8, roughness: 0.25 }),
        );
        blade.position.set(0.1, h + 0.02, 0);
        blade.rotation.y = 0.2;
        item.add(block, hole, blade);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.35));
        break;
      }

      case 'prop/pencil-shavings': {
        colliderKind = 'none';
        const woodMat = new THREE.MeshStandardMaterial({
          color: '#e5cb9c',
          roughness: 0.85,
          side: THREE.DoubleSide,
        });
        const rimMat = new THREE.MeshStandardMaterial({
          color: '#eab842',
          roughness: 0.72,
          side: THREE.DoubleSide,
        });

        const curls: Array<[number, number, number, number]> = [
          [0, 0, 0.3, 1.0],
          [1.6, 1.1, 1.4, 0.85],
          [-1.3, 1.4, -0.9, 0.9],
          [0.9, -1.5, 2.3, 0.75],
          [-1.8, -0.7, 0.8, 0.7],
        ];
        for (const [ox, oz, rot, sc] of curls) {
          const fan = new THREE.CircleGeometry(0.95 * sc * s, 7, 0, Math.PI * 0.72);
          fan.rotateX(-Math.PI / 2);
          const curl = new THREE.Mesh(fan, woodMat);
          curl.position.set(ox * s, 0.045, oz * s);
          curl.rotation.y = rot;
          curl.rotation.z = 0.08;
          curl.receiveShadow = true;

          const rimGeo = new THREE.RingGeometry(0.76 * sc * s, 0.96 * sc * s, 7, 1, 0, Math.PI * 0.72);
          rimGeo.rotateX(-Math.PI / 2);
          const rim = new THREE.Mesh(rimGeo, rimMat);
          rim.position.set(ox * s, 0.052, oz * s);
          rim.rotation.y = rot;
          rim.rotation.z = 0.08;
          item.add(curl, rim);
        }
        break;
      }

      case 'prop/pencil-case': {
        // Hard-shell tin pencil box (~18.4 x 6.4 x 2.9 cm -> 13.8 x 4.8 x 2.15m)
        // Sized naturally to plug Desk 1's final hairpin shortcut at true tabletop scale!
        const w = 4.8 * s;
        const d = 13.8 * s;
        const h = 2.15 * s;
        const col = p.tint ?? '#567ea8';
        const topTex = createWhiteboxLabelTexture(p.label ?? 'PENCIL BOX', col, '#6d94bd', '#eef3f9');
        const topMat = new THREE.MeshStandardMaterial({
          map: topTex,
          roughness: 0.45,
          metalness: 0.28,
        });
        const sideMat = new THREE.MeshStandardMaterial({
          color: '#466a91',
          roughness: 0.48,
          metalness: 0.32,
        });
        const seamMat = new THREE.MeshStandardMaterial({
          color: '#222b38',
          roughness: 0.65,
        });
        const claspMat = new THREE.MeshStandardMaterial({
          color: '#d4dde8',
          roughness: 0.28,
          metalness: 0.78,
        });

        const baseBox = makeLabeledBox(w, h, d, topMat, sideMat);
        baseBox.position.y = h * 0.5;
        // Clamshell lid split line around the upper third + front metal latch clasp
        const seam = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.12, d + 0.08), seamMat);
        seam.position.y = h * 0.66;
        const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.55, 1.45), claspMat);
        clasp.position.set(w * 0.5 + 0.06, h * 0.66, 0);
        clasp.castShadow = true;
        item.add(baseBox, seam, clasp);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.6));
        break;
      }

      case 'prop/pencil-cup': {
        // Cylindrical desktop pencil organizer cup (~8.4 cm dia x 9.6 cm tall -> r=3.1m, h=6.4m)
        const r = 3.1 * s;
        const h = 6.4 * s;
        const cupMat = new THREE.MeshStandardMaterial({
          color: '#3e526b',
          roughness: 0.52,
          metalness: 0.18,
        });
        const rimMat = new THREE.MeshStandardMaterial({
          color: '#cfd7e3',
          roughness: 0.3,
          metalness: 0.72,
        });
        const interiorMat = new THREE.MeshStandardMaterial({ color: '#1a202c', roughness: 0.9 });

        const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.9, h, 16), cupMat);
        body.position.y = h * 0.5;
        body.castShadow = true;
        body.receiveShadow = true;

        const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.98, 0.16, 8, 16), rimMat);
        rim.rotation.x = Math.PI * 0.5;
        rim.position.y = h;

        const hole = new THREE.Mesh(new THREE.CircleGeometry(r * 0.88, 16), interiorMat);
        hole.rotation.x = -Math.PI * 0.5;
        hole.position.y = h - 0.08;

        item.add(body, rim, hole);

        // 4 colorful whitebox pencils/markers poking out the top at jaunty angles
        const sticks: Array<[number, number, number, number, string]> = [
          [0.9, 0.4, 0.22, -0.14, '#f2c144'],
          [-0.8, 0.7, -0.18, -0.2, '#e05a54'],
          [-0.5, -0.9, -0.15, 0.24, '#5496d8'],
          [0.7, -0.8, 0.2, 0.18, '#5bbf8a'],
        ];
        for (const [ox, oz, rx, rz, col] of sticks) {
          const stick = new THREE.Mesh(
            new THREE.CylinderGeometry(0.26, 0.26, h * 1.15, 6),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 }),
          );
          stick.position.set(ox, h * 0.88, oz);
          stick.rotation.set(rx, 0, rz);
          stick.castShadow = true;
          item.add(stick);
        }

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeCircleRing(r * 1.04, 14));
        break;
      }

      case 'prop/geometry-tin': {
        // Classic rectangular metal math/geometry set tin (~17.6 x 9.0 x 2.1 cm -> 13.2 x 6.8 x 1.6m)
        const w = 13.2 * s;
        const d = 6.8 * s;
        const h = 1.6 * s;
        const topTex = createWhiteboxLabelTexture(
          p.label ?? 'MATH SET',
          '#c5d0de',
          '#b4c1d1',
          '#1d2736',
        );
        const topMat = new THREE.MeshStandardMaterial({
          map: topTex,
          roughness: 0.34,
          metalness: 0.58,
        });
        const sideMat = new THREE.MeshStandardMaterial({
          color: '#9aa7b8',
          roughness: 0.38,
          metalness: 0.62,
        });
        const lidRimMat = new THREE.MeshStandardMaterial({
          color: '#344154',
          roughness: 0.55,
        });

        const tin = makeLabeledBox(w, h, d, topMat, sideMat);
        tin.position.y = h * 0.5;
        const lidSeam = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.1, d + 0.08), lidRimMat);
        lidSeam.position.y = h * 0.72;
        item.add(tin, lidSeam);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.5));
        break;
      }

      case 'prop/card-box': {
        // Chunky school index-card / chalk box (~12.8 x 8.5 x 3.6 cm -> 9.6 x 6.4 x 2.7m)
        const w = 9.6 * s;
        const d = 6.4 * s;
        const h = 2.7 * s;
        const col = p.tint ?? '#d9a45b';
        const topTex = createWhiteboxLabelTexture(p.label ?? 'CARDS', col, '#c79248', '#2a1f12');
        const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.74 });
        const sideMat = new THREE.MeshStandardMaterial({ color: '#bd8a42', roughness: 0.78 });
        const rimMat = new THREE.MeshStandardMaterial({ color: '#3b2c1a', roughness: 0.8 });

        const box = makeLabeledBox(w, h, d, topMat, sideMat);
        box.position.y = h * 0.5;
        const seam = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.1, d + 0.08), rimMat);
        seam.position.y = h * 0.74;
        item.add(box, seam);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.4));
        break;
      }

      case 'prop/eraser': {
        // True-scale classic two-tone pink/blue school eraser (~6.6 x 3.2 x 1.5 cm -> 5.0 x 2.4 x 1.15m)
        const w = 2.4 * s;
        const d = 5.0 * s;
        const h = 1.15 * s;
        const pinkMat = new THREE.MeshStandardMaterial({ color: '#e5838d', roughness: 0.86 });
        const blueMat = new THREE.MeshStandardMaterial({ color: '#5a87b8', roughness: 0.88 });
        const sleeveMat = new THREE.MeshStandardMaterial({ color: '#eef2f7', roughness: 0.68 });
        const bandMat = new THREE.MeshStandardMaterial({ color: '#2d3748', roughness: 0.72 });

        const pinkLen = d * 0.6;
        const blueLen = d * 0.4;
        const pinkMesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, pinkLen), pinkMat);
        pinkMesh.position.set(0, h * 0.5, d * 0.5 - pinkLen * 0.5);
        pinkMesh.castShadow = true;
        pinkMesh.receiveShadow = true;

        const blueMesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, blueLen), blueMat);
        blueMesh.position.set(0, h * 0.5, -d * 0.5 + blueLen * 0.5);
        blueMesh.castShadow = true;
        blueMesh.receiveShadow = true;

        const sleeve = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, h + 0.05, d * 0.44), sleeveMat);
        sleeve.position.set(0, (h + 0.05) * 0.5, 0.1);
        sleeve.castShadow = true;

        const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.03, 0.32), bandMat);
        band.position.set(0, h + 0.065, 0.1);
        item.add(pinkMesh, blueMesh, sleeve, band);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.3));
        break;
      }

      case 'prop/mini-eraser': {
        // Standard handheld pink eraser (~6.0 x 3.0 x 1.4 cm)
        const w = 4.5 * s;
        const d = 2.3 * s;
        const h = 1.05 * s;
        const topTex = createWhiteboxLabelTexture(p.label ?? 'ERASER', '#e89098', '#dc7e87', '#381e22');
        const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.85 });
        const sideMat = new THREE.MeshStandardMaterial({ color: '#de828b', roughness: 0.86 });

        const block = makeLabeledBox(w, h, d, topMat, sideMat);
        block.position.y = h * 0.5;
        item.add(block);

        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(w * 0.5, d * 0.5, 0.35));
        break;
      }

      case 'prop/stapler': {
        // Classic weighted desktop stapler (~16.8 x 5.0 x 5.6 cm -> 12.6 x 3.8 x 4.2m)
        // Placed inside Desk 2's Hairpin #2 to block cutting across the inside of the banked binders!
        const len = 12.6 * s;
        const w = 3.8 * s;
        const h = 4.2 * s;
        const armCol = p.tint ?? '#c84b44';
        const topTex = createWhiteboxLabelTexture(p.label ?? 'STAPLER', armCol, '#b43e38', '#f8f2f2');
        const armTopMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.44, metalness: 0.16 });
        const armSideMat = new THREE.MeshStandardMaterial({ color: armCol, roughness: 0.46, metalness: 0.16 });
        const baseMat = new THREE.MeshStandardMaterial({ color: '#2b3240', roughness: 0.68 });
        const metalMat = new THREE.MeshStandardMaterial({
          color: '#cfd7e3',
          roughness: 0.28,
          metalness: 0.8,
        });

        // Weighted rubber-bottomed anvil base plate
        const basePlate = new THREE.Mesh(new THREE.BoxGeometry(len, 0.72 * s, w), baseMat);
        basePlate.position.y = 0.36 * s;
        basePlate.castShadow = true;
        basePlate.receiveShadow = true;

        // Metallic staple anvil insert near the front (-X nose toward the binders)
        const anvil = new THREE.Mesh(new THREE.BoxGeometry(2.2 * s, 0.12 * s, w * 0.52), metalMat);
        anvil.position.set(-len * 0.36, 0.74 * s, 0);

        // Rear hinge block (+X end)
        const hinge = new THREE.Mesh(new THREE.BoxGeometry(2.4 * s, 2.2 * s, w * 0.76), baseMat);
        hinge.position.set(len * 0.36, 1.45 * s, 0);
        hinge.castShadow = true;

        // Silver staple magazine rail tucked under the upper arm
        const rail = new THREE.Mesh(new THREE.BoxGeometry(len * 0.74, 0.9 * s, w * 0.56), metalMat);
        rail.position.set(-0.2 * s, 1.85 * s, 0);
        rail.rotation.z = -0.06;
        rail.castShadow = true;

        // Iconic upper hinged stapler arm with whitebox stencil label
        const arm = makeLabeledBox(len * 0.92, 1.55 * s, w * 0.82, armTopMat, armSideMat);
        arm.position.set(-0.25 * s, 2.85 * s, 0);
        arm.rotation.z = -0.07;

        // Rounded front striker cap on top of the nose
        const noseCap = new THREE.Mesh(new THREE.BoxGeometry(2.8 * s, 0.42 * s, w * 0.84), baseMat);
        noseCap.position.set(-len * 0.34, 3.85 * s, 0);
        noseCap.rotation.z = -0.07;
        noseCap.castShadow = true;

        item.add(basePlate, anvil, hinge, rail, arm, noseCap);
        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(len * 0.5, w * 0.5, 0.45));
        break;
      }

      case 'prop/tape-dispenser': {
        // Classic weighted desktop tape dispenser (~12.8 x 5.0 x 5.6 cm -> 9.6 x 3.8 x 4.2m)
        // Proper sled profile: tall rounded rear reel housing + open tape roll cradle + low front cutter nose
        const len = 9.6 * s;
        const width = 3.8 * s;
        const height = 4.2 * s;
        const bodyMat = new THREE.MeshStandardMaterial({ color: '#394252', roughness: 0.54, metalness: 0.14 });
        const sideWallMat = new THREE.MeshStandardMaterial({ color: '#2e3645', roughness: 0.6 });
        const bladeMat = new THREE.MeshStandardMaterial({ color: '#d4dde8', roughness: 0.26, metalness: 0.82 });
        const hubMat = new THREE.MeshStandardMaterial({ color: '#1e2430', roughness: 0.65 });
        const rollMat = new THREE.MeshStandardMaterial({
          color: '#ede7c8',
          transparent: true,
          opacity: 0.84,
          roughness: 0.32,
        });

        // Side-profile sled shape extruded along Z (centered on Z = 0)
        const sledShape = new THREE.Shape();
        const xBack = -len * 0.5;
        const xFront = len * 0.5;
        sledShape.moveTo(xBack + 0.5, 0);
        sledShape.lineTo(xFront - 0.3, 0);
        sledShape.lineTo(xFront, 0.65 * s);
        sledShape.lineTo(xFront - 0.15, 1.65 * s); // Front cutter lip
        sledShape.lineTo(xFront - 2.6 * s, 1.65 * s); // Tape bridge deck
        sledShape.lineTo(xBack + 4.3 * s, 3.65 * s); // Rise into rear reel cheeks
        sledShape.lineTo(xBack + 1.4 * s, height);
        sledShape.lineTo(xBack, height * 0.72);
        sledShape.lineTo(xBack, 0.5 * s);
        sledShape.closePath();

        // Two side cheeks flanking the tape roll cavity + solid weighted bottom sled
        const cheekThick = width * 0.22;
        const cheekGeo = new THREE.ExtrudeGeometry(sledShape, {
          depth: cheekThick,
          bevelEnabled: true,
          bevelThickness: 0.08,
          bevelSize: 0.08,
          bevelSegments: 1,
        });
        const leftCheek = new THREE.Mesh(cheekGeo, bodyMat);
        leftCheek.position.set(0, 0, -width * 0.5);
        leftCheek.castShadow = true;
        leftCheek.receiveShadow = true;

        const rightCheek = new THREE.Mesh(cheekGeo, bodyMat);
        rightCheek.position.set(0, 0, width * 0.5 - cheekThick);
        rightCheek.castShadow = true;
        rightCheek.receiveShadow = true;

        // Solid weighted lower chassis & front cutter deck spanning full width
        const lowerDeck = new THREE.Mesh(
          new THREE.BoxGeometry(len * 0.94, 1.55 * s, width * 0.92),
          sideWallMat,
        );
        lowerDeck.position.set(0.1 * s, 0.78 * s, 0);
        lowerDeck.castShadow = true;
        lowerDeck.receiveShadow = true;

        // Visible translucent tape roll + dark core hub sitting snugly in the rear cradle
        const rollR = 1.95 * s;
        const rollW = width * 0.52;
        const rollX = -len * 0.18;
        const rollY = 2.45 * s;
        const tapeRoll = new THREE.Mesh(new THREE.CylinderGeometry(rollR, rollR, rollW, 18), rollMat);
        tapeRoll.rotation.x = Math.PI * 0.5;
        tapeRoll.position.set(rollX, rollY, 0);
        tapeRoll.castShadow = true;

        const coreHub = new THREE.Mesh(
          new THREE.CylinderGeometry(rollR * 0.48, rollR * 0.48, rollW + 0.12, 14),
          hubMat,
        );
        coreHub.rotation.x = Math.PI * 0.5;
        coreHub.position.set(rollX, rollY, 0);

        // Translucent ribbon of tape stretching from roll top down to the front cutter lip
        const tapeStrip = new THREE.Mesh(
          new THREE.BoxGeometry(len * 0.44, 0.06, rollW * 0.94),
          rollMat,
        );
        tapeStrip.position.set(len * 0.14, 2.72 * s, 0);
        tapeStrip.rotation.z = -0.44;

        // Metallic serrated cutter bar at the front nose
        const cutterBar = new THREE.Mesh(
          new THREE.BoxGeometry(0.45 * s, 0.22 * s, width * 0.68),
          bladeMat,
        );
        cutterBar.position.set(xFront - 0.28 * s, 1.72 * s, 0);

        item.add(leftCheek, rightCheek, lowerDeck, tapeRoll, coreHub, tapeStrip, cutterBar);
        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeChamferedRectRing(len * 0.5, width * 0.5, 0.45));
        break;
      }

      case 'prop/glue-stick': {
        // Tall upright glue stick (~3.2 cm dia x 8.4 cm tall -> ~2.5:1 silhouette)
        const r = 1.25 * s;
        const h = 6.2 * s;
        const capH = h * 0.22;
        const baseH = h * 0.1;
        const bodyMat = new THREE.MeshStandardMaterial({ color: '#f0f3f8', roughness: 0.58 });
        const capMat = new THREE.MeshStandardMaterial({ color: '#e05347', roughness: 0.52 });
        const baseMat = new THREE.MeshStandardMaterial({ color: '#d9483b', roughness: 0.55 });
        const bandTex = createWhiteboxLabelTexture(p.label ?? 'GLUE', '#4576c4', '#3865ad', '#f4f7fb');
        const bandMat = new THREE.MeshStandardMaterial({ map: bandTex, roughness: 0.58 });

        const twistBase = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.03, r * 1.03, baseH, 14), baseMat);
        twistBase.position.y = baseH * 0.5;
        twistBase.castShadow = true;

        const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h - capH - baseH, 14), bodyMat);
        cyl.position.y = baseH + (h - capH - baseH) * 0.5;
        cyl.castShadow = true;
        cyl.receiveShadow = true;

        const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.04, r * 1.04, capH, 14), capMat);
        cap.position.y = h - capH * 0.5;
        cap.castShadow = true;

        const topLabel = new THREE.Mesh(new THREE.CircleGeometry(r * 0.9, 14), bandMat);
        topLabel.rotation.x = -Math.PI * 0.5;
        topLabel.position.y = h + 0.015;

        item.add(twistBase, cyl, cap, topLabel);
        pushWallPolygon(wallCollider, p.x, p.z, p.angle, makeCircleRing(r * 1.08, 12));
        break;
      }

      case 'prop/sticky-notes': {
        // Standard 3x3 inch sticky note cube (~7.8 x 7.8 x 1.4 cm)
        const size = 6.0 * s;
        const h = 1.05 * s;
        const topTex = createWhiteboxLabelTexture(
          p.label ?? 'STICKY',
          '#f7e67c',
          '#efe06c',
          '#3a3414',
          'notes',
        );
        const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.78 });
        const sideMat = new THREE.MeshStandardMaterial({ color: '#e5d464', roughness: 0.82 });

        const cube = makeLabeledBox(size, h, size, topMat, sideMat);
        cube.position.y = h * 0.5;
        item.add(cube);

        pushWallPolygon(
          wallCollider,
          p.x,
          p.z,
          p.angle,
          makeChamferedRectRing(size * 0.5, size * 0.5, 0.35),
        );
        break;
      }
    }

    item.userData = {
      propId: p.id,
      assetRef: p.assetRef,
      colliderKind,
    };
    root.add(item);
  }

  const sampleHeight = (x: number, z: number): number => {
    let maxH = 0;
    for (const b of bumpBoxes) {
      const dx = x - b.cx;
      const dz = z - b.cz;
      const c = Math.cos(b.angle);
      const s = Math.sin(b.angle);
      const lx = dx * c + dz * s;
      const lz = -dx * s + dz * c;
      if (Math.abs(lx) > b.halfLen || Math.abs(lz) > b.halfW) continue;
      const absZ = Math.abs(lz);
      const h =
        absZ <= b.halfTop
          ? b.height
          : b.height * Math.max(0, 1 - (absZ - b.halfTop) / (b.halfW - b.halfTop));
      if (h > maxH) maxH = h;
    }
    return maxH;
  };

  return { group: root, placements, sampleHeight };
}
