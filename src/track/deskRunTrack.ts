import * as THREE from 'three';
import { assetRegistry } from '../assets/meshAssetLoader';
import { DESK_PROPS_BUNDLE_URL } from '../assets/propCatalog';
import type { BuiltTrack, CheckpointGate, TrackSpawn } from './trackTypes';
import {
  buildDeskProps,
  DESK_RUN_PROP_PLACEMENTS,
  type ColliderSink,
} from './deskProps';

// Two raised desk platforms separated by a 12m gap along X
const DESK1_MIN_X = -92;
const DESK1_MAX_X = -6;
const DESK2_MIN_X = 6;
const DESK2_MAX_X = 92;
const DESK_MIN_Z = -50;
const DESK_MAX_Z = 50;
const DESK_SLAB_DEPTH = 2.8;
const FLOOR_Y = -22;

const ROAD_HALF_WIDTH = 5.2;

// North crossing: Twin parallel rulers bridging Desk 1 -> Desk 2 (heading +X)
const BRIDGE_Z = -36;
const BRIDGE_HEIGHT = 0.15;
const BRIDGE_BEVEL_LEN = 0.95;
const BRIDGE_UNDERSIDE_Y = -0.24;
const BRIDGE_HALF_WIDTH = 2.1; // Total bridge width = 4.2m (narrow jeopardy vs 10.4m road!)

interface BridgeRulerSpec {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  visualZ0: number;
  visualZ1: number;
}

const BRIDGE_RULERS: readonly BridgeRulerSpec[] = [
  // North ruler (slightly shifted west)
  {
    x0: -9.6,
    x1: 9.2,
    z0: BRIDGE_Z - BRIDGE_HALF_WIDTH,
    z1: BRIDGE_Z,
    visualZ0: BRIDGE_Z - BRIDGE_HALF_WIDTH,
    visualZ1: BRIDGE_Z - 0.03,
  },
  // South ruler (slightly shifted east for hand-placed tabletop feel)
  {
    x0: -9.0,
    x1: 9.8,
    z0: BRIDGE_Z,
    z1: BRIDGE_Z + BRIDGE_HALF_WIDTH,
    visualZ0: BRIDGE_Z + 0.03,
    visualZ1: BRIDGE_Z + BRIDGE_HALF_WIDTH,
  },
];

// South crossing: Propped-up folder wedge ramp jumping Desk 2 -> Desk 1 (heading -X)
const JUMP_Z = 36;
const FOLDER_ENTRY_X = 13.8; // Flush entry on Desk 2 with long silky lead-in (zero chassis bottom-out!)
const FOLDER_LIP_X = 4.2; // Overhangs Desk 2 edge (+6.0) by 1.8m -> 10.2m clear air gap to Desk 1 (-6.0)
const FOLDER_LENGTH = FOLDER_ENTRY_X - FOLDER_LIP_X; // 9.6m
const FOLDER_HALF_WIDTH = 5.8; // 11.6m wide (wider than the 10.4m chalk road so wide entries never clip!)
const FOLDER_SIDE_APRON = 1.2; // Smooth beveled collider side aprons so even way-off-track entries glide up
const FOLDER_LEADIN_U = 0.45; // 4.3m gradual concave transition
const FOLDER_SLOPE = 0.285; // tan(15.9 deg) -> lip height ~2.12m

// Hairpin #2 (inner west switchback on Desk 2): Two interlocked portrait A4 ring binders.
// Each binder is true portrait A4 (~20.4m spine x 16.8m depth -> 1.21:1 ratio at 0.75m/cm scale),
// placed so the entire 180-deg hairpin (including the inside apex) climbs the ~9.6 deg banked slope!
const BINDER_SPINE_X = 7.6; // Perched 1.6m back from Desk 2's abyss cliff edge (+6.0)
const BINDER_OPEN_X = 24.4; // Thin open page edge resting flush on Desk 2 (16.8m A4 portrait width)
const BINDER_MIN_Z = -20.8; // North binder outer edge (20.4m portrait spine length)
const BINDER_SPLIT_Z = -0.4; // Center seam where the two portrait A4 ring binders interlock
const BINDER_MAX_Z = 20.0; // South binder outer edge (20.4m portrait spine length)
const BINDER_SPINE_HEIGHT = 2.45; // Chunky lever-arch spine height -> ~9.6 deg banked hairpin slope
const BINDER_SIDE_APRON = 1.0;

// Beveled ruler obstacles dropped across the track to bounce over

interface RulerObstacleSpec {
  cx: number;
  cz: number;
  /** Angle (radians) of the ruler's long axis relative to +X in the XZ plane. */
  angle: number;
  length: number;
  totalWidth: number;
  topWidth: number;
  height: number;
}

const RULER_OBSTACLES: readonly RulerObstacleSpec[] = [
  // 1. Across Desk 1's fast west straight (road goes -Z, ruler spans X with slight tilt)
  {
    cx: -78,
    cz: -10,
    angle: 0.16,
    length: 12.6,
    totalWidth: 1.95,
    topWidth: 0.65,
    height: 0.28,
  },
  // 2. Across Desk 2's first switchback leg (road goes -X, ruler spans Z with slight tilt)
  {
    cx: 48,
    cz: -12,
    angle: Math.PI * 0.5 - 0.18,
    length: 12.4,
    totalWidth: 1.95,
    topWidth: 0.65,
    height: 0.28,
  },
  // 3. Across Desk 2's second switchback leg (road goes +X, ruler spans Z with opposite tilt)
  {
    cx: 50,
    cz: 10,
    angle: Math.PI * 0.5 + 0.2,
    length: 12.4,
    totalWidth: 1.95,
    topWidth: 0.65,
    height: 0.28,
  },
];

interface CenterSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  safe: boolean;
}

/**
 * Collects watertight triangulated geometry for the Rapier static ground collider.
 */
class ColliderBuilder implements ColliderSink {
  readonly positions: number[] = [];
  readonly indices: number[] = [];

  pushTriangle(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
  ): void {
    const base = this.positions.length / 3;
    this.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.indices.push(base, base + 1, base + 2);
  }

  /** Pushes a quad (a, b, c, d) in CCW winding order facing outward. */
  pushQuad(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ): void {
    const base = this.positions.length / 3;
    this.positions.push(
      a[0], a[1], a[2],
      b[0], b[1], b[2],
      c[0], c[1], c[2],
      d[0], d[1], d[2],
    );
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  toColliderArrays(): { vertices: Float32Array; indices: Uint32Array } {
    return {
      vertices: new Float32Array(this.positions),
      indices: new Uint32Array(this.indices),
    };
  }
}

function isOnDesk1(x: number, z: number, margin = 0): boolean {
  return (
    x >= DESK1_MIN_X - margin &&
    x <= DESK1_MAX_X + margin &&
    z >= DESK_MIN_Z - margin &&
    z <= DESK_MAX_Z + margin
  );
}

function isOnDesk2(x: number, z: number, margin = 0): boolean {
  return (
    x >= DESK2_MIN_X - margin &&
    x <= DESK2_MAX_X + margin &&
    z >= DESK_MIN_Z - margin &&
    z <= DESK_MAX_Z + margin
  );
}

/** Smooth concave-to-linear profile for the folder jump ramp (0 at entry -> ~1.82m at launch lip). */
function evalFolderRampHeightAtX(x: number): number {
  const u = (FOLDER_ENTRY_X - x) / FOLDER_LENGTH;
  if (u <= 0 || u > 1.0001) return 0;
  const uc = Math.min(1, u);
  const slopeRun = FOLDER_SLOPE * FOLDER_LENGTH;
  if (uc <= FOLDER_LEADIN_U) {
    return (0.5 * slopeRun * uc * uc) / FOLDER_LEADIN_U;
  }
  return 0.5 * slopeRun * FOLDER_LEADIN_U + slopeRun * (uc - FOLDER_LEADIN_U);
}

function sampleFolderRampHeight(x: number, z: number): number {
  if (
    x < FOLDER_LIP_X ||
    x > FOLDER_ENTRY_X ||
    z < JUMP_Z - FOLDER_HALF_WIDTH ||
    z > JUMP_Z + FOLDER_HALF_WIDTH
  ) {
    return 0;
  }
  return evalFolderRampHeightAtX(x);
}

/**
 * Smooth continuous banked wedge profile for the two folded A4 ring binders:
 * - Zero-slope concave lead-in over the first 16% at the thin open edge (snag-free entry)
 * - Continuous ~6.3 deg linear incline across the entire 180-deg banked hairpin
 * - Subtle rounded spine crown over the final 6% at the cliff-facing binder spine
 */
function evalBinderHeightAtX(x: number): number {
  const len = BINDER_OPEN_X - BINDER_SPINE_X;
  const u = (BINDER_OPEN_X - x) / len;
  if (u <= 0) return 0;
  if (u >= 1) return BINDER_SPINE_HEIGHT;

  const leadIn = 0.22;
  const spineRound = 0.08;
  const slope = 1 / (1 - 0.5 * (leadIn + spineRound));
  const roundStart = 1 - spineRound;

  if (u < leadIn) {
    return BINDER_SPINE_HEIGHT * ((0.5 * slope * u * u) / leadIn);
  }
  if (u <= roundStart) {
    return BINDER_SPINE_HEIGHT * (0.5 * slope * leadIn + slope * (u - leadIn));
  }
  const rem = 1 - u;
  return BINDER_SPINE_HEIGHT * (1 - (0.5 * slope * rem * rem) / spineRound);
}

function sampleBinderHeight(x: number, z: number): number {
  if (
    x < BINDER_SPINE_X ||
    x > BINDER_OPEN_X ||
    z < BINDER_MIN_Z ||
    z > BINDER_MAX_Z
  ) {
    return 0;
  }
  return evalBinderHeightAtX(x);
}

function sampleBridgeRulerHeight(x: number, z: number): number {
  let maxH = -Infinity;
  for (const r of BRIDGE_RULERS) {
    if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue;
    let h = BRIDGE_HEIGHT;
    if (x < r.x0 + BRIDGE_BEVEL_LEN) {
      h = BRIDGE_HEIGHT * ((x - r.x0) / BRIDGE_BEVEL_LEN);
    } else if (x > r.x1 - BRIDGE_BEVEL_LEN) {
      h = BRIDGE_HEIGHT * ((r.x1 - x) / BRIDGE_BEVEL_LEN);
    }
    if (h > maxH) maxH = h;
  }
  return maxH;
}

function sampleRulerObstacleHeight(x: number, z: number): number {
  let maxH = 0;
  for (const r of RULER_OBSTACLES) {
    const dx = x - r.cx;
    const dz = z - r.cz;
    const c = Math.cos(r.angle);
    const s = Math.sin(r.angle);
    // Project onto ruler local frame: local X along ruler length, local Z across bevel width
    const lx = dx * c + dz * s;
    const lz = -dx * s + dz * c;
    const halfLen = r.length * 0.5;
    const halfW = r.totalWidth * 0.5;
    if (Math.abs(lx) > halfLen || Math.abs(lz) > halfW) continue;

    const halfTop = r.topWidth * 0.5;
    const absZ = Math.abs(lz);
    let h: number;
    if (absZ <= halfTop) {
      h = r.height;
    } else {
      const bevelW = halfW - halfTop;
      h = r.height * Math.max(0, 1 - (absZ - halfTop) / bevelW);
    }
    if (h > maxH) maxH = h;
  }
  return maxH;
}

function sampleDeskRunHeight(x: number, z: number): number {
  let y = 0;
  const bridgeH = sampleBridgeRulerHeight(x, z);
  if (bridgeH > -Infinity) {
    y = Math.max(y, bridgeH);
  }
  const binderH = sampleBinderHeight(x, z);
  if (binderH > y) y = binderH;
  const folderH = sampleFolderRampHeight(x, z);
  if (folderH > y) y = folderH;
  const obsH = sampleRulerObstacleHeight(x, z);
  if (obsH > y) y = obsH;
  return y;
}

/**
 * Effective road half-width tapers smoothly down to the narrow twin-ruler bridge on the
 * north crossing approaches so both the checkerboard road and chalk outline funnel cleanly.
 */
function effectiveRoadHalfWidthAt(x: number, z: number): number {
  if (z < -24 && Math.abs(x) < 18) {
    // Taper from full 5.2m at |x| >= 16 down to 2.25m at |x| <= 9.5
    const ax = Math.abs(x);
    const t = THREE.MathUtils.clamp((ax - 9.5) / (16.5 - 9.5), 0, 1);
    const smooth = t * t * (3 - 2 * t);
    return THREE.MathUtils.lerp(BRIDGE_HALF_WIDTH + 0.12, ROAD_HALF_WIDTH, smooth);
  }
  return ROAD_HALF_WIDTH;
}

function buildCenterline(sampleCount = 560): CenterSample[] {
  // Clockwise closed circuit across Desk 1 (left) and Desk 2 (right):
  // West fast straight -> NW Chicane #1 -> Narrow Ruler Bridge (Desk 1 -> Desk 2) ->
  // Desk 2 NE sweeper -> Switchback Hairpins (with ruler obstacles) ->
  // Jump Run-Up Straight -> Folder Ramp (Desk 2 -> Desk 1) -> Chicane #2 -> Start/Finish
  const controlPoints = [
    // Desk 1 West Start/Finish Straight (heading -Z)
    new THREE.Vector3(-78, 0, 22),
    new THREE.Vector3(-78, 0, 8),
    new THREE.Vector3(-78, 0, -10),
    new THREE.Vector3(-78, 0, -26),
    // NW Turn + Chicane #1
    new THREE.Vector3(-72, 0, -38),
    new THREE.Vector3(-60, 0, -40),
    new THREE.Vector3(-48, 0, -27),
    new THREE.Vector3(-34, 0, -36),
    // Ruler Bridge Approach, Crossing & Exit (straight along z = -36, heading +X)
    new THREE.Vector3(-18, 0, -36),
    new THREE.Vector3(-6, 0, -36),
    new THREE.Vector3(6, 0, -36),
    new THREE.Vector3(20, 0, -36),
    // Desk 2 North Straight + NE Sweeper
    new THREE.Vector3(44, 0, -38),
    new THREE.Vector3(66, 0, -38),
    new THREE.Vector3(78, 0, -28),
    new THREE.Vector3(77, 0, -16),
    // Desk 2 Switchback Leg 1 (heading -X along z = -12)
    new THREE.Vector3(64, 0, -12),
    new THREE.Vector3(46, 0, -12),
    new THREE.Vector3(28, 0, -12),
    // Desk 2 Hairpin 1 (banked high up onto the portrait A4 ring binders beside the abyss!)
    new THREE.Vector3(16.5, 0, -7),
    new THREE.Vector3(14.2, 0, 0),
    new THREE.Vector3(17.8, 0, 8),
    // Desk 2 Switchback Leg 2 (heading +X along z = +10)
    new THREE.Vector3(32, 0, 10),
    new THREE.Vector3(50, 0, 10),
    new THREE.Vector3(68, 0, 10),
    // Desk 2 Hairpin 2 (near outer east edge at x = +92)
    new THREE.Vector3(79, 0, 15),
    new THREE.Vector3(82, 0, 24),
    new THREE.Vector3(76, 0, 33),
    // Desk 2 Jump Run-Up Straight + Folder Jump (straight along z = +36, heading -X)
    new THREE.Vector3(62, 0, 36),
    new THREE.Vector3(40, 0, 36),
    new THREE.Vector3(16, 0, 36),
    new THREE.Vector3(4, 0, 36),
    // Desk 1 Landing Straight
    new THREE.Vector3(-6, 0, 36),
    new THREE.Vector3(-28, 0, 36),
    // Desk 1 South Chicane #2 -> SW Sweeper back onto West Straight
    new THREE.Vector3(-39, 0, 34),
    new THREE.Vector3(-47, 0, 22),
    new THREE.Vector3(-57, 0, 22),
    new THREE.Vector3(-66, 0, 34),
    new THREE.Vector3(-75, 0, 34),
    new THREE.Vector3(-78, 0, 26),
  ];

  const curve = new THREE.CatmullRomCurve3(controlPoints, true, 'centripetal', 0.5);
  const spaced = curve.getSpacedPoints(sampleCount);
  // getSpacedPoints(N) returns N+1 points where last == first
  const pts = spaced.slice(0, sampleCount);

  const isSampleSafeForRespawn = (x: number, z: number): boolean => {
    // Never respawn over the open gap or right on desk ledges
    if (x > -8.5 && x < 8.5) return false;
    // Bridge zone -> walk back to clean aligned approach on Desk 1
    if (z < -24 && x > -15.5 && x < 11.5) return false;
    // Folder jump & last ~28m of run-up -> walk back to give full acceleration run-up from rest!
    if (z > 24 && x > -8.5 && x < 38.0) return false;
    // Keep respawn safely back from the binder spine cliff edge
    if (x < 11.5 && z > BINDER_MIN_Z && z < BINDER_MAX_Z) return false;
    // Avoid spawning perched directly on a beveled ruler obstacle
    for (const r of RULER_OBSTACLES) {
      if (Math.hypot(x - r.cx, z - r.cz) < 3.0) return false;
    }
    return isOnDesk1(x, z, -2.5) || isOnDesk2(x, z, -2.5);
  };

  const result: CenterSample[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[(i - 1 + pts.length) % pts.length]!;
    const curr = pts[i]!;
    const next = pts[(i + 1) % pts.length]!;
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    result.push({
      x: curr.x,
      z: curr.z,
      tx: dx / len,
      tz: dz / len,
      safe: isSampleSafeForRespawn(curr.x, curr.z),
    });
  }
  return result;
}

function distanceToCenterline(x: number, z: number, centerline: CenterSample[]): number {
  let minSq = Infinity;
  const n = centerline.length;
  for (let i = 0; i < n; i++) {
    const a = centerline[i]!;
    const b = centerline[(i + 1) % n]!;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const apx = x - a.x;
    const apz = z - a.z;
    const abLenSq = abx * abx + abz * abz;
    const proj = abLenSq > 0 ? Math.max(0, Math.min(1, (apx * abx + apz * abz) / abLenSq)) : 0;
    const cx = a.x + abx * proj;
    const cz = a.z + abz * proj;
    const dx = x - cx;
    const dz = z - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

function createCheckerboardTexture(
  lightHex: string,
  darkHex: string,
  cells = 8,
  pixelSize = 512,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d')!;
  const step = pixelSize / cells;

  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? lightHex : darkHex;
      ctx.fillRect(x * step, y * step, step, step);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createStartFinishTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const cols = 16;
  const rows = 4;
  const cw = canvas.width / cols;
  const ch = canvas.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f7f8fb' : '#161922';
      ctx.fillRect(c * cw, r * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates a whitebox ruler texture with crisp graduation ticks along both long edges
 * and subtle checkerboard/wood-grain contrast so rulers read unmistakably from overhead.
 */
function createRulerTexture(
  baseHex: string,
  stripeHex: string,
  tickHex: string,
  majorCount = 20,
): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Subtle checkerboard/striped whitebox ruler base
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);

  const cellW = w / (majorCount * 2);
  ctx.fillStyle = stripeHex;
  for (let i = 0; i < majorCount * 2; i++) {
    if (i % 2 === 0) {
      ctx.fillRect(i * cellW, 0, cellW, h * 0.5);
    } else {
      ctx.fillRect(i * cellW, h * 0.5, cellW, h * 0.5);
    }
  }

  // Subtle center spine line
  ctx.strokeStyle = tickHex;
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.5);
  ctx.lineTo(w, h * 0.5);
  ctx.stroke();

  // Crisp graduation ticks along top and bottom edges
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = tickHex;
  const subCount = majorCount * 4;
  for (let i = 1; i < subCount; i++) {
    const x = (i / subCount) * w;
    const isMajor = i % 4 === 0;
    const isHalf = i % 2 === 0 && !isMajor;
    const tickLen = isMajor ? 46 : isHalf ? 30 : 18;
    const tickW = isMajor ? 5 : 3;
    ctx.fillRect(x - tickW * 0.5, 0, tickW, tickLen);
    ctx.fillRect(x - tickW * 0.5, h - tickLen, tickW, tickLen);
  }

  // Major unit numerals
  ctx.globalAlpha = 0.85;
  ctx.font = 'bold 26px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 1; i < majorCount; i++) {
    if (i % 2 !== 0) continue;
    const x = (i / majorCount) * w;
    ctx.fillText(String(i), x, 72);
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates a soft powdery chalk-stripe texture for the non-blocking track edge outlines.
 */
function createChalkLineTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    // Soft feathered chalk edge across width
    const edge = Math.min(v / 0.22, (1 - v) / 0.22, 1);
    const edgeMask = edge * edge * (3 - 2 * edge);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const wave =
        0.5 +
        0.24 * Math.sin(u * Math.PI * 6 + v * 4.5) +
        0.16 * Math.cos(u * Math.PI * 14 - v * 9.0) +
        0.1 * Math.sin(u * Math.PI * 26 + v * 15.0);
      const grain = 0.78 + 0.22 * wave;
      const alpha = Math.max(0, Math.min(1, edgeMask * grain));
      const idx = (y * w + x) * 4;
      d[idx] = 247;
      d[idx + 1] = 249;
      d[idx + 2] = 252;
      d[idx + 3] = Math.round(alpha * 235);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Builds one raised desk platform:
 * - High-res vertex-colored checkerboard tabletop mesh (visual)
 * - Clean low-poly watertight slab (top + 4 sides) added to Rapier ground collider
 * - Whitebox desk trim, recessed apron, and 4 chunky legs down to the studio floor
 */
function buildDeskPlatform(
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  centerline: CenterSample[],
  checkerTex: THREE.CanvasTexture,
  collider: ColliderBuilder,
): THREE.Group {
  const deskGroup = new THREE.Group();

  // 1. High-res vertex-colored visual tabletop
  const nx = Math.round((maxX - minX) / 0.8) + 1;
  const nz = Math.round((maxZ - minZ) / 0.8) + 1;
  const vertCount = nx * nz;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  const cRoad = new THREE.Color('#ffffff');
  const cDesk = new THREE.Color('#7f8a98'); // Clean whitebox drafting-desk slate surround
  const cLandingTint = new THREE.Color('#fff1cc'); // Subtle highlight on Desk 1 jump landing pad

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + (iz / (nz - 1)) * (maxZ - minZ);
    for (let ix = 0; ix < nx; ix++) {
      const x = minX + (ix / (nx - 1)) * (maxX - minX);
      const idx = iz * nx + ix;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = 0;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = x / 20;
      uvs[idx * 2 + 1] = z / 20;

      const dist = distanceToCenterline(x, z, centerline);
      const halfW = effectiveRoadHalfWidthAt(x, z);

      let col = cDesk;
      if (dist <= halfW) {
        col = cRoad;
        // Subtle warm landing-zone highlight on Desk 1 right after the folder jump
        if (x >= -24 && x <= -6 && Math.abs(z - JUMP_Z) <= halfW) {
          const fade = 1 - Math.abs(x + 15) / 11;
          if (fade > 0) {
            col = cRoad.clone().lerp(cLandingTint, fade * 0.55);
          }
        }
      } else if (dist <= halfW + 0.55) {
        const t = (dist - halfW) / 0.55;
        col = cRoad.clone().lerp(cDesk, t);
      }

      colors[idx * 3] = col.r;
      colors[idx * 3 + 1] = col.g;
      colors[idx * 3 + 2] = col.b;
    }
  }

  const quadCount = (nx - 1) * (nz - 1);
  const indices = new Uint32Array(quadCount * 6);
  let ptr = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  topGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  topGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  topGeo.setIndex(new THREE.BufferAttribute(indices, 1));
  topGeo.computeVertexNormals();

  const topMat = new THREE.MeshStandardMaterial({
    map: checkerTex,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.04,
  });
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.receiveShadow = true;
  deskGroup.add(topMesh);

  // 2. Seam-free low-poly Rapier collider slab (top + 4 vertical faces)
  const yTop = 0;
  const yBot = -DESK_SLAB_DEPTH;
  // Top (+Y)
  collider.pushQuad(
    [minX, yTop, minZ],
    [minX, yTop, maxZ],
    [maxX, yTop, maxZ],
    [maxX, yTop, minZ],
  );
  // South (+Z)
  collider.pushQuad(
    [minX, yTop, maxZ],
    [minX, yBot, maxZ],
    [maxX, yBot, maxZ],
    [maxX, yTop, maxZ],
  );
  // North (-Z)
  collider.pushQuad(
    [maxX, yTop, minZ],
    [maxX, yBot, minZ],
    [minX, yBot, minZ],
    [minX, yTop, minZ],
  );
  // East (+X)
  collider.pushQuad(
    [maxX, yTop, maxZ],
    [maxX, yBot, maxZ],
    [maxX, yBot, minZ],
    [maxX, yTop, minZ],
  );
  // West (-X)
  collider.pushQuad(
    [minX, yTop, minZ],
    [minX, yBot, minZ],
    [minX, yBot, maxZ],
    [minX, yTop, maxZ],
  );

  // 3. Blocked-out whitebox desk slab sides, recessed under-apron, and 4 chunky desk legs
  const widthX = maxX - minX;
  const depthZ = maxZ - minZ;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  const slabMat = new THREE.MeshStandardMaterial({
    color: '#535e6d',
    roughness: 0.72,
    metalness: 0.06,
  });
  const slabGeo = new THREE.BoxGeometry(widthX, DESK_SLAB_DEPTH, depthZ);
  const slabMesh = new THREE.Mesh(slabGeo, slabMat);
  // Slightly recessed below y=0 (-0.015) so topMesh owns the top face with zero z-fighting
  slabMesh.position.set(cx, -DESK_SLAB_DEPTH * 0.5 - 0.015, cz);
  slabMesh.castShadow = true;
  slabMesh.receiveShadow = true;
  deskGroup.add(slabMesh);

  // Thin crisp whitebox edge trim band around the top rim of the desk
  const trimMat = new THREE.MeshStandardMaterial({
    color: '#c7cfd9',
    roughness: 0.6,
    metalness: 0.05,
  });
  const trimH = 0.24;
  const trimThick = 0.14;
  const northTrim = new THREE.Mesh(
    new THREE.BoxGeometry(widthX + trimThick * 2, trimH, trimThick),
    trimMat,
  );
  northTrim.position.set(cx, -trimH * 0.5 - 0.02, minZ - trimThick * 0.45);
  const southTrim = northTrim.clone();
  southTrim.position.z = maxZ + trimThick * 0.45;
  const westTrim = new THREE.Mesh(
    new THREE.BoxGeometry(trimThick, trimH, depthZ),
    trimMat,
  );
  westTrim.position.set(minX - trimThick * 0.45, -trimH * 0.5 - 0.02, cz);
  const eastTrim = westTrim.clone();
  eastTrim.position.x = maxX + trimThick * 0.45;
  deskGroup.add(northTrim, southTrim, westTrim, eastTrim);

  // Recessed apron box under slab
  const apronMat = new THREE.MeshStandardMaterial({
    color: '#343d4b',
    roughness: 0.82,
    metalness: 0.08,
  });
  const apronH = 2.4;
  const apronMesh = new THREE.Mesh(
    new THREE.BoxGeometry(widthX - 7.5, apronH, depthZ - 7.5),
    apronMat,
  );
  apronMesh.position.set(cx, -DESK_SLAB_DEPTH - apronH * 0.5, cz);
  deskGroup.add(apronMesh);

  // Four chunky whitebox desk legs reaching down to the studio floor
  const legSize = 4.6;
  const legH = Math.abs(FLOOR_Y) - DESK_SLAB_DEPTH;
  const legGeo = new THREE.BoxGeometry(legSize, legH, legSize);
  const legMat = new THREE.MeshStandardMaterial({
    color: '#3c4656',
    roughness: 0.78,
    metalness: 0.1,
  });
  const legInset = 7.0;
  const legCoords: Array<[number, number]> = [
    [minX + legInset, minZ + legInset],
    [maxX - legInset, minZ + legInset],
    [minX + legInset, maxZ - legInset],
    [maxX - legInset, maxZ - legInset],
  ];
  for (const [lx, lz] of legCoords) {
    const leg = new THREE.Mesh(legGeo, legMat);
    leg.position.set(lx, -DESK_SLAB_DEPTH - legH * 0.5, lz);
    deskGroup.add(leg);
  }

  return deskGroup;
}

/**
 * Builds the narrow twin-ruler bridge connecting Desk 1 to Desk 2 across the north gap.
 */
function buildRulerBridge(
  rulerTex: THREE.CanvasTexture,
  collider: ColliderBuilder,
): THREE.Group {
  const group = new THREE.Group();

  const topMat = new THREE.MeshStandardMaterial({
    map: rulerTex,
    roughness: 0.62,
    metalness: 0.05,
  });
  const sideMat = new THREE.MeshStandardMaterial({
    color: '#b7aa8e',
    roughness: 0.72,
    metalness: 0.04,
  });

  for (const r of BRIDGE_RULERS) {
    const xStations = [r.x0, r.x0 + BRIDGE_BEVEL_LEN, r.x1 - BRIDGE_BEVEL_LEN, r.x1];
    const yStations = [0, BRIDGE_HEIGHT, BRIDGE_HEIGHT, 0];

    // 1. Physics collider (contiguous Z spans meeting cleanly at BRIDGE_Z with zero micro-gap)
    for (let s = 0; s < 3; s++) {
      const xa = xStations[s]!;
      const xb = xStations[s + 1]!;
      const ya = yStations[s]!;
      const yb = yStations[s + 1]!;
      // Top drivable surface (+Y)
      collider.pushQuad(
        [xa, ya, r.z0],
        [xa, ya, r.z1],
        [xb, yb, r.z1],
        [xb, yb, r.z0],
      );
    }
    // Side walls along the unsupported middle span so falling cars don't clip through bridge thickness
    const midX0 = xStations[1]!;
    const midX1 = xStations[2]!;
    // North face (-Z)
    collider.pushQuad(
      [midX1, BRIDGE_HEIGHT, r.z0],
      [midX1, BRIDGE_UNDERSIDE_Y, r.z0],
      [midX0, BRIDGE_UNDERSIDE_Y, r.z0],
      [midX0, BRIDGE_HEIGHT, r.z0],
    );
    // South face (+Z)
    collider.pushQuad(
      [midX0, BRIDGE_HEIGHT, r.z1],
      [midX0, BRIDGE_UNDERSIDE_Y, r.z1],
      [midX1, BRIDGE_UNDERSIDE_Y, r.z1],
      [midX1, BRIDGE_HEIGHT, r.z1],
    );

    // 2. Visual beveled ruler mesh (with subtle 0.06m visual gap between the two parallel rulers)
    const vz0 = r.visualZ0;
    const vz1 = r.visualZ1;
    const topPos: number[] = [];
    const topUv: number[] = [];
    const topIdx: number[] = [];
    const len = r.x1 - r.x0;

    for (let s = 0; s < 4; s++) {
      const x = xStations[s]!;
      const y = yStations[s]!;
      const u = (x - r.x0) / len;
      topPos.push(x, y + 0.004, vz0, x, y + 0.004, vz1);
      // CanvasTexture uses flipY = true (v = 1 is canvas top), so -Z (vz0) maps to v = 1
      topUv.push(u, 1, u, 0);
    }
    for (let s = 0; s < 3; s++) {
      const i0 = s * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      // CCW (+Y): (i0, i1, i3) and (i0, i3, i2)
      topIdx.push(i0, i1, i3, i0, i3, i2);
    }

    const topGeo = new THREE.BufferGeometry();
    topGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
    topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(topUv, 2));
    topGeo.setIndex(topIdx);
    topGeo.computeVertexNormals();
    const topMesh = new THREE.Mesh(topGeo, topMat);
    topMesh.castShadow = true;
    topMesh.receiveShadow = true;
    group.add(topMesh);

    // Solid underside body block so the rulers have crisp thickness over the desk gap
    const bodyLen = r.x1 - r.x0 - BRIDGE_BEVEL_LEN * 1.4;
    const bodyH = BRIDGE_HEIGHT - BRIDGE_UNDERSIDE_Y;
    const bodyGeo = new THREE.BoxGeometry(bodyLen, bodyH, vz1 - vz0);
    const bodyMesh = new THREE.Mesh(bodyGeo, sideMat);
    bodyMesh.position.set(
      (r.x0 + r.x1) * 0.5,
      (BRIDGE_HEIGHT + BRIDGE_UNDERSIDE_Y) * 0.5 - 0.006,
      (vz0 + vz1) * 0.5,
    );
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    group.add(bodyMesh);
  }

  return group;
}

/**
 * Builds the propped-up folder jump ramp at Desk 2's south gap edge (heading -X -> Desk 1).
 */
function buildFolderJumpRamp(collider: ColliderBuilder): THREE.Group {
  const group = new THREE.Group();
  const z0 = JUMP_Z - FOLDER_HALF_WIDTH;
  const z1 = JUMP_Z + FOLDER_HALF_WIDTH;
  const segs = 20;
  const leafThickness = 0.11;

  // 1. Curved folder top leaf (both visual & Rapier ground collider)
  const topPos: number[] = [];
  const topUv: number[] = [];
  const topIdx: number[] = [];

  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs; // 0 at entry (+11.6) -> 1 at launch lip (+4.8)
    const x = FOLDER_ENTRY_X - u * FOLDER_LENGTH;
    const y = evalFolderRampHeightAtX(x);
    xs.push(x);
    ys.push(y);
    topPos.push(x, y, z0, x, y, z1);
    topUv.push(u, 0, u, 1);
  }

  for (let i = 0; i < segs; i++) {
    const i0 = i * 2;
    const i1 = i0 + 1;
    const i2 = i0 + 2;
    const i3 = i0 + 3;
    // As i increases, x DECREASES. Check (+Y) winding:
    // v0=(x_i, z0), v1=(x_i, z1), v2=(x_{i+1}, z0), v3=(x_{i+1}, z1)
    // (v2 - v0) = (-dx, +dy, 0), (v1 - v0) = (0, 0, +dz)
    // (v2 - v0) x (v1 - v0) = (dy*dz, dx*dz, 0) -> (+Y and +X outward normal!)
    topIdx.push(i0, i2, i1, i1, i2, i3);

    const xa = xs[i]!;
    const ya = ys[i]!;
    const xb = xs[i + 1]!;
    const yb = ys[i + 1]!;
    collider.pushQuad([xa, ya, z0], [xb, yb, z0], [xb, yb, z1], [xa, ya, z1]);

    // Smooth beveled side aprons on Desk 2 so cars entering from outside the ramp
    // glide up onto it instead of ever wedging underneath the elevated leaf
    if (xb >= DESK2_MIN_X) {
      const z0Outer = z0 - FOLDER_SIDE_APRON;
      const z1Outer = z1 + FOLDER_SIDE_APRON;
      // North apron (-Z slope down to y=0)
      collider.pushQuad([xa, 0, z0Outer], [xb, 0, z0Outer], [xb, yb, z0], [xa, ya, z0]);
      // South apron (+Z slope down to y=0)
      collider.pushQuad([xa, ya, z1], [xb, yb, z1], [xb, 0, z1Outer], [xa, 0, z1Outer]);
    }
  }

  // Front lip vertical face & side skirts on collider so a slow/off-angle car never clips inside
  const lipY = ys[segs]!;
  collider.pushQuad(
    [FOLDER_LIP_X, lipY, z0],
    [FOLDER_LIP_X, lipY - leafThickness, z0],
    [FOLDER_LIP_X, lipY - leafThickness, z1],
    [FOLDER_LIP_X, lipY, z1],
  );

  const folderTex = createCheckerboardTexture('#f2e5c2', '#e4d3a4', 8, 512);
  folderTex.repeat.set(1.5, 2.0);
  const topMat = new THREE.MeshStandardMaterial({
    map: folderTex,
    roughness: 0.68,
    metalness: 0.03,
  });

  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
  topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(topUv, 2));
  topGeo.setIndex(topIdx);
  topGeo.computeVertexNormals();
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.castShadow = true;
  topMesh.receiveShadow = true;
  group.add(topMesh);

  // Side walls & underside thickness of the upper folder leaf (visual)
  const leafSidePos: number[] = [];
  const leafSideIdx: number[] = [];
  const pushSideQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    const base = leafSidePos.length / 3;
    leafSidePos.push(...a, ...b, ...c, ...d);
    leafSideIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < segs; i++) {
    const xa = xs[i]!;
    const ya = ys[i]!;
    const xb = xs[i + 1]!;
    const yb = ys[i + 1]!;
    const yaB = Math.max(0, ya - leafThickness);
    const ybB = Math.max(0, yb - leafThickness);
    // North edge (-Z)
    pushSideQuad([xa, ya, z0], [xa, yaB, z0], [xb, ybB, z0], [xb, yb, z0]);
    // South edge (+Z)
    pushSideQuad([xb, yb, z1], [xb, ybB, z1], [xa, yaB, z1], [xa, ya, z1]);
    // Underside
    pushSideQuad([xa, yaB, z0], [xa, yaB, z1], [xb, ybB, z1], [xb, ybB, z0]);
  }
  // Launch lip thickness cap (-X face)
  pushSideQuad(
    [FOLDER_LIP_X, lipY, z0],
    [FOLDER_LIP_X, lipY - leafThickness, z0],
    [FOLDER_LIP_X, lipY - leafThickness, z1],
    [FOLDER_LIP_X, lipY, z1],
  );

  const leafSideGeo = new THREE.BufferGeometry();
  leafSideGeo.setAttribute('position', new THREE.Float32BufferAttribute(leafSidePos, 3));
  leafSideGeo.setIndex(leafSideIdx);
  leafSideGeo.computeVertexNormals();
  const leafSideMat = new THREE.MeshStandardMaterial({
    color: '#cbb886',
    roughness: 0.72,
    metalness: 0.03,
  });
  const leafSideMesh = new THREE.Mesh(leafSideGeo, leafSideMat);
  leafSideMesh.castShadow = true;
  leafSideMesh.receiveShadow = true;
  group.add(leafSideMesh);

  // Bottom flat folder cover sheet lying on Desk 2 underneath the propped leaf
  const baseCoverLen = FOLDER_ENTRY_X - DESK2_MIN_X;
  const baseCoverGeo = new THREE.BoxGeometry(baseCoverLen, 0.05, FOLDER_HALF_WIDTH * 2);
  const baseCoverMat = new THREE.MeshStandardMaterial({
    color: '#d9c694',
    roughness: 0.78,
  });
  const baseCover = new THREE.Mesh(baseCoverGeo, baseCoverMat);
  baseCover.position.set(DESK2_MIN_X + baseCoverLen * 0.5, 0.025, JUMP_Z);
  baseCover.receiveShadow = true;
  group.add(baseCover);

  // Iconic manila file-folder index tab jutting off the south side of the angled leaf
  const tabGeo = new THREE.BoxGeometry(2.6, 0.08, 0.85);
  const tabMesh = new THREE.Mesh(tabGeo, leafSideMat);
  const tabX = FOLDER_LIP_X + 1.8;
  const tabY = evalFolderRampHeightAtX(tabX) - 0.04;
  tabMesh.position.set(tabX, tabY, z1 + 0.4);
  tabMesh.rotation.z = -Math.atan(FOLDER_SLOPE);
  tabMesh.castShadow = true;
  group.add(tabMesh);

  // Blocked-out whitebox eraser/prop tucked cleanly underneath the tall end of the folder
  // Height is computed at its lowest (east) edge so it NEVER pokes through the sloped top leaf!
  const propX = 6.65;
  const propDepthX = 1.1;
  const lowestRampYUnderProp = evalFolderRampHeightAtX(propX + propDepthX * 0.5);
  const propH = Math.max(0.25, lowestRampYUnderProp - leafThickness - 0.12);
  const propGeo = new THREE.BoxGeometry(propDepthX, propH, FOLDER_HALF_WIDTH * 1.45);
  const propMat = new THREE.MeshStandardMaterial({
    color: '#d9777f', // Classic whitebox pink-eraser accent under the folder
    roughness: 0.82,
  });
  const propMesh = new THREE.Mesh(propGeo, propMat);
  propMesh.position.set(propX, propH * 0.5 + 0.05, JUMP_Z);
  propMesh.castShadow = true;
  propMesh.receiveShadow = true;
  group.add(propMesh);

  return group;
}

/**
 * Builds two interlocked A4 ring binders on Desk 2's second hairpin so the track curves
 * around a continuously banked incline rising toward the overhanging binder spines at the abyss.
 */
function buildHairpinRingBinders(
  centerline: CenterSample[],
  checkerTex: THREE.CanvasTexture,
  collider: ColliderBuilder,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'desk2_hairpin_ring_binders';
  group.userData = {
    propId: 'desk2_hairpin_ring_binders',
    assetRef: 'prop/ring-binder-pair',
    colliderKind: 'ground',
  };

  const cRoad = new THREE.Color('#ffffff');
  const cNorthBinder = new THREE.Color('#6a86ab'); // Whitebox slate-navy A4 ring binder
  const cSouthBinder = new THREE.Color('#a86c72'); // Whitebox warm-burgundy A4 ring binder

  // 1. High-res vertex-colored sloped checkerboard top cover across BOTH interlocked binders
  const nx = 34;
  const nz = 48;
  const vertCount = nx * nz;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let iz = 0; iz < nz; iz++) {
    const z = BINDER_MIN_Z + (iz / (nz - 1)) * (BINDER_MAX_Z - BINDER_MIN_Z);
    const binderCoverCol = z <= BINDER_SPLIT_Z ? cNorthBinder : cSouthBinder;
    for (let ix = 0; ix < nx; ix++) {
      const x = BINDER_SPINE_X + (ix / (nx - 1)) * (BINDER_OPEN_X - BINDER_SPINE_X);
      const y = evalBinderHeightAtX(x);
      const idx = iz * nx + ix;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y + 0.005;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = x / 20;
      uvs[idx * 2 + 1] = z / 20;

      const dist = distanceToCenterline(x, z, centerline);
      let col = binderCoverCol;
      if (dist <= ROAD_HALF_WIDTH) {
        // Subtle cover-color tinting along the banked road so the binder surface still reads
        col = cRoad.clone().lerp(binderCoverCol, 0.1);
      } else if (dist <= ROAD_HALF_WIDTH + 0.55) {
        const t = (dist - ROAD_HALF_WIDTH) / 0.55;
        col = cRoad.clone().lerp(binderCoverCol, 0.1 + 0.9 * t);
      }

      colors[idx * 3] = col.r;
      colors[idx * 3 + 1] = col.g;
      colors[idx * 3 + 2] = col.b;
    }
  }

  const quadCount = (nx - 1) * (nz - 1);
  const indices = new Uint32Array(quadCount * 6);
  let ptr = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  topGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  topGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  topGeo.setIndex(new THREE.BufferAttribute(indices, 1));
  topGeo.computeVertexNormals();

  const topMat = new THREE.MeshStandardMaterial({
    map: checkerTex,
    vertexColors: true,
    roughness: 0.7,
    metalness: 0.05,
  });
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.castShadow = true;
  topMesh.receiveShadow = true;
  group.add(topMesh);

  // 2. Seam-free 24-segment Rapier ground collider + beveled side aprons on Desk 2
  const segs = 24;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs; // 0 at open edge (+32.2) -> 1 at cliff spine (+5.4)
    const x = BINDER_OPEN_X - u * (BINDER_OPEN_X - BINDER_SPINE_X);
    xs.push(x);
    ys.push(evalBinderHeightAtX(x));
  }

  for (let i = 0; i < segs; i++) {
    const xa = xs[i]!;
    const ya = ys[i]!;
    const xb = xs[i + 1]!;
    const yb = ys[i + 1]!;
    // Sloped drivable binder cover (+Y, +X)
    collider.pushQuad([xa, ya, BINDER_MIN_Z], [xb, yb, BINDER_MIN_Z], [xb, yb, BINDER_MAX_Z], [xa, ya, BINDER_MAX_Z]);

    // Smooth beveled collider side aprons on Desk 2 so wide entries glide up cleanly
    if (xb >= DESK2_MIN_X) {
      collider.pushQuad(
        [xa, 0, BINDER_MIN_Z - BINDER_SIDE_APRON],
        [xb, 0, BINDER_MIN_Z - BINDER_SIDE_APRON],
        [xb, yb, BINDER_MIN_Z],
        [xa, ya, BINDER_MIN_Z],
      );
      collider.pushQuad(
        [xa, ya, BINDER_MAX_Z],
        [xb, yb, BINDER_MAX_Z],
        [xb, 0, BINDER_MAX_Z + BINDER_SIDE_APRON],
        [xa, 0, BINDER_MAX_Z + BINDER_SIDE_APRON],
      );
    }
  }
  // Vertical west spine wall face (-X) so falling cars never clip inside the binder wedge
  collider.pushQuad(
    [BINDER_SPINE_X, BINDER_SPINE_HEIGHT, BINDER_MIN_Z],
    [BINDER_SPINE_X, 0, BINDER_MIN_Z],
    [BINDER_SPINE_X, 0, BINDER_MAX_Z],
    [BINDER_SPINE_X, BINDER_SPINE_HEIGHT, BINDER_MAX_Z],
  );

  // 3. Visual binder wedge side walls (white paper pages tucked between angled top & flat bottom cover)
  const coverThick = 0.16;
  const paperPos: number[] = [];
  const paperIdx: number[] = [];
  const coverEdgePos: number[] = [];
  const coverEdgeIdx: number[] = [];

  const pushTriQuad = (
    posArr: number[],
    idxArr: number[],
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    const base = posArr.length / 3;
    posArr.push(...a, ...b, ...c, ...d);
    idxArr.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const pageInsetZ = 0.25;
  for (let i = 0; i < segs; i++) {
    const xa = xs[i]!;
    const ya = ys[i]!;
    const xb = xs[i + 1]!;
    const yb = ys[i + 1]!;
    const yaCoverBot = Math.max(0, ya - coverThick);
    const ybCoverBot = Math.max(0, yb - coverThick);

    // Top cover rim edges on North (-Z) and South (+Z)
    pushTriQuad(
      coverEdgePos,
      coverEdgeIdx,
      [xa, ya, BINDER_MIN_Z],
      [xa, yaCoverBot, BINDER_MIN_Z],
      [xb, ybCoverBot, BINDER_MIN_Z],
      [xb, yb, BINDER_MIN_Z],
    );
    pushTriQuad(
      coverEdgePos,
      coverEdgeIdx,
      [xb, yb, BINDER_MAX_Z],
      [xb, ybCoverBot, BINDER_MAX_Z],
      [xa, yaCoverBot, BINDER_MAX_Z],
      [xa, ya, BINDER_MAX_Z],
    );

    // Recessed white A4 paper block filling the wedge between top & bottom covers
    const yaPageTop = Math.max(0.05, ya - coverThick * 0.9);
    const ybPageTop = Math.max(0.05, yb - coverThick * 0.9);
    const pageBaseY = 0.08;
    if (yaPageTop > pageBaseY || ybPageTop > pageBaseY) {
      // North paper edge (-Z)
      pushTriQuad(
        paperPos,
        paperIdx,
        [xa, Math.max(pageBaseY, yaPageTop), BINDER_MIN_Z + pageInsetZ],
        [xa, pageBaseY, BINDER_MIN_Z + pageInsetZ],
        [xb, pageBaseY, BINDER_MIN_Z + pageInsetZ],
        [xb, Math.max(pageBaseY, ybPageTop), BINDER_MIN_Z + pageInsetZ],
      );
      // South paper edge (+Z)
      pushTriQuad(
        paperPos,
        paperIdx,
        [xb, Math.max(pageBaseY, ybPageTop), BINDER_MAX_Z - pageInsetZ],
        [xb, pageBaseY, BINDER_MAX_Z - pageInsetZ],
        [xa, pageBaseY, BINDER_MAX_Z - pageInsetZ],
        [xa, Math.max(pageBaseY, yaPageTop), BINDER_MAX_Z - pageInsetZ],
      );
    }
  }

  const coverEdgeGeo = new THREE.BufferGeometry();
  coverEdgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(coverEdgePos, 3));
  coverEdgeGeo.setIndex(coverEdgeIdx);
  coverEdgeGeo.computeVertexNormals();
  const coverEdgeMat = new THREE.MeshStandardMaterial({
    color: '#465468',
    roughness: 0.68,
    metalness: 0.08,
  });
  const coverEdgeMesh = new THREE.Mesh(coverEdgeGeo, coverEdgeMat);
  coverEdgeMesh.castShadow = true;
  group.add(coverEdgeMesh);

  const paperGeo = new THREE.BufferGeometry();
  paperGeo.setAttribute('position', new THREE.Float32BufferAttribute(paperPos, 3));
  paperGeo.setIndex(paperIdx);
  paperGeo.computeVertexNormals();
  const paperMat = new THREE.MeshStandardMaterial({
    color: '#edeae0',
    roughness: 0.88,
  });
  const paperMesh = new THREE.Mesh(paperGeo, paperMat);
  paperMesh.castShadow = true;
  paperMesh.receiveShadow = true;
  group.add(paperMesh);

  // 4. Distinct thick binder spines along the west cliff edge (x = BINDER_SPINE_X)
  //    with white spine label pockets + classic metallic circular finger-pull rings!
  const northLen = BINDER_SPLIT_Z - BINDER_MIN_Z;
  const southLen = BINDER_MAX_Z - BINDER_SPLIT_Z;
  const northCz = (BINDER_MIN_Z + BINDER_SPLIT_Z) * 0.5;
  const southCz = (BINDER_SPLIT_Z + BINDER_MAX_Z) * 0.5;

  const northSpineMat = new THREE.MeshStandardMaterial({ color: '#4c6587', roughness: 0.62 });
  const southSpineMat = new THREE.MeshStandardMaterial({ color: '#874f55', roughness: 0.62 });
  const labelMat = new THREE.MeshStandardMaterial({ color: '#f3f5f9', roughness: 0.72 });
  const ringMat = new THREE.MeshStandardMaterial({
    color: '#d0d8e4',
    roughness: 0.28,
    metalness: 0.78,
  });
  const holeMat = new THREE.MeshStandardMaterial({ color: '#1b202a', roughness: 0.85 });

  const buildSpineSegment = (cz: number, len: number, mat: THREE.Material) => {
    const spineW = 0.42;
    const spine = new THREE.Mesh(
      new THREE.BoxGeometry(spineW, BINDER_SPINE_HEIGHT - 0.04, len - 0.14),
      mat,
    );
    spine.position.set(BINDER_SPINE_X + spineW * 0.45, (BINDER_SPINE_HEIGHT - 0.04) * 0.5, cz);
    spine.castShadow = true;
    spine.receiveShadow = true;
    group.add(spine);

    // Crisp white spine index label pocket on the cliff-facing (-X) spine face
    const label = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, BINDER_SPINE_HEIGHT * 0.54, len * 0.34),
      labelMat,
    );
    label.position.set(BINDER_SPINE_X - 0.04, BINDER_SPINE_HEIGHT * 0.52, cz - len * 0.12);
    group.add(label);

    // Classic lever-arch metallic finger-pull eyelet ring + dark hole
    const ringZ = cz + len * 0.24;
    const ringY = BINDER_SPINE_HEIGHT * 0.5;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.11, 8, 16), ringMat);
    ring.rotation.y = Math.PI * 0.5;
    ring.position.set(BINDER_SPINE_X - 0.05, ringY, ringZ);
    const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.08, 14), holeMat);
    hole.rotation.z = Math.PI * 0.5;
    hole.position.set(BINDER_SPINE_X - 0.02, ringY, ringZ);
    group.add(ring, hole);
  };

  buildSpineSegment(northCz, northLen, northSpineMat);
  buildSpineSegment(southCz, southLen, southSpineMat);

  // 5. Crisp visual interlock seam ribbon along z = BINDER_SPLIT_Z where the two binders fold together
  const seamPos: number[] = [];
  const seamIdx: number[] = [];
  const seamHalfW = 0.14;
  for (let i = 0; i < segs; i++) {
    const xa = xs[i]!;
    const ya = ys[i]! + 0.022;
    const xb = xs[i + 1]!;
    const yb = ys[i + 1]! + 0.022;
    pushTriQuad(
      seamPos,
      seamIdx,
      [xa, ya, BINDER_SPLIT_Z - seamHalfW],
      [xb, yb, BINDER_SPLIT_Z - seamHalfW],
      [xb, yb, BINDER_SPLIT_Z + seamHalfW],
      [xa, ya, BINDER_SPLIT_Z + seamHalfW],
    );
  }
  const seamGeo = new THREE.BufferGeometry();
  seamGeo.setAttribute('position', new THREE.Float32BufferAttribute(seamPos, 3));
  seamGeo.setIndex(seamIdx);
  seamGeo.computeVertexNormals();
  const seamMat = new THREE.MeshStandardMaterial({
    color: '#252d3b',
    roughness: 0.78,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const seamMesh = new THREE.Mesh(seamGeo, seamMat);
  seamMesh.receiveShadow = true;
  group.add(seamMesh);

  // Flat lower binder back covers resting on Desk 2 (recessed 2.6m back from the thin east lip
  // so it never pokes through the zero-slope concave entry curve!)
  const baseCoverEndX = BINDER_OPEN_X - 2.6;
  const baseCoverLen = baseCoverEndX - BINDER_SPINE_X;
  const baseCover = new THREE.Mesh(
    new THREE.BoxGeometry(baseCoverLen, 0.06, BINDER_MAX_Z - BINDER_MIN_Z),
    coverEdgeMat,
  );
  baseCover.position.set(
    (BINDER_SPINE_X + baseCoverEndX) * 0.5,
    0.03,
    (BINDER_MIN_Z + BINDER_MAX_Z) * 0.5,
  );
  baseCover.receiveShadow = true;
  group.add(baseCover);

  return group;
}

/**
 * Builds the beveled ruler obstacles laid across the track so cars bounce playfully over them.
 */
function buildRulerObstacles(
  rulerTex: THREE.CanvasTexture,
  collider: ColliderBuilder,
): THREE.Group {
  const group = new THREE.Group();
  const topMat = new THREE.MeshStandardMaterial({
    map: rulerTex,
    roughness: 0.6,
    metalness: 0.05,
  });
  const endMat = new THREE.MeshStandardMaterial({
    color: '#b4a88e',
    roughness: 0.72,
  });

  for (const r of RULER_OBSTACLES) {
    const halfLen = r.length * 0.5;
    const halfW = r.totalWidth * 0.5;
    const halfTop = r.topWidth * 0.5;
    const c = Math.cos(r.angle);
    const s = Math.sin(r.angle);

    const toWorld = (lx: number, y: number, lz: number): [number, number, number] => [
      r.cx + lx * c - lz * s,
      y,
      r.cz + lx * s + lz * c,
    ];

    const zStations = [-halfW, -halfTop, halfTop, halfW];
    const yStations = [0, r.height, r.height, 0];
    // CanvasTexture uses flipY = true (v = 1 is canvas top), so local -Z (-halfW) maps to v = 1
    const vStations = [1, 0.7, 0.3, 0];

    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];

    for (let k = 0; k < 4; k++) {
      const lz = zStations[k]!;
      const y = yStations[k]!;
      const v = vStations[k]!;
      const pL = toWorld(-halfLen, y, lz);
      const pR = toWorld(halfLen, y, lz);
      pos.push(pL[0], pL[1], pL[2], pR[0], pR[1], pR[2]);
      uv.push(0, v, 1, v);
    }

    for (let k = 0; k < 3; k++) {
      const i0 = k * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      // Local +X is right (i0->i1), local +Z is forward (i0->i2); CCW (+Y) is (i0, i2, i1) & (i1, i2, i3)
      idx.push(i0, i2, i1, i1, i2, i3);

      const p0 = toWorld(-halfLen, yStations[k]!, zStations[k]!);
      const p1 = toWorld(halfLen, yStations[k]!, zStations[k]!);
      const p2 = toWorld(-halfLen, yStations[k + 1]!, zStations[k + 1]!);
      const p3 = toWorld(halfLen, yStations[k + 1]!, zStations[k + 1]!);
      collider.pushQuad(p0, p2, p3, p1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, topMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    // Trapezoidal end caps at lx = -halfLen and lx = +halfLen
    const capPos: number[] = [];
    const capIdx: number[] = [];
    const pushEndCap = (lx: number, flip: boolean) => {
      const base = capPos.length / 3;
      const a = toWorld(lx, 0, -halfW);
      const b = toWorld(lx, r.height, -halfTop);
      const cPt = toWorld(lx, r.height, halfTop);
      const d = toWorld(lx, 0, halfW);
      capPos.push(...a, ...b, ...cPt, ...d);
      if (flip) {
        capIdx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      } else {
        capIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    };
    pushEndCap(-halfLen, true);
    pushEndCap(halfLen, false);
    const capGeo = new THREE.BufferGeometry();
    capGeo.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
    capGeo.setIndex(capIdx);
    capGeo.computeVertexNormals();
    const capMesh = new THREE.Mesh(capGeo, endMat);
    capMesh.castShadow = true;
    group.add(capMesh);
  }

  return group;
}

/**
 * Builds soft non-colliding chalk-style outline ribbons along both sides of the track on the desks.
 */
function buildSoftChalkOutlines(centerline: CenterSample[]): THREE.Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const stripHalfW = 0.24; // 0.48m crisp soft-edged chalk stripe
  const n = centerline.length;

  const isInsideOutlineZone = (x: number, z: number): boolean => {
    const onDesk =
      (x >= DESK1_MIN_X + 0.3 && x <= DESK1_MAX_X - 0.3 && z >= DESK_MIN_Z + 0.3 && z <= DESK_MAX_Z - 0.3) ||
      (x >= DESK2_MIN_X + 0.3 && x <= DESK2_MAX_X - 0.3 && z >= DESK_MIN_Z + 0.3 && z <= DESK_MAX_Z - 0.3);
    if (!onDesk) return false;
    // Break chalk outline cleanly around the folder ramp footprint
    if (
      x >= FOLDER_LIP_X - 0.4 &&
      x <= FOLDER_ENTRY_X + 0.4 &&
      Math.abs(z - JUMP_Z) <= FOLDER_HALF_WIDTH + 0.6
    ) {
      return false;
    }
    return true;
  };

  for (const side of [-1, 1] as const) {
    let runU = 0;
    for (let i = 0; i < n; i++) {
      const a = centerline[i]!;
      const b = centerline[(i + 1) % n]!;

      const hwA = effectiveRoadHalfWidthAt(a.x, a.z);
      const hwB = effectiveRoadHalfWidthAt(b.x, b.z);
      // Right vector in XZ: (-tz, tx)
      const rxA = -a.tz;
      const rzA = a.tx;
      const rxB = -b.tz;
      const rzB = b.tx;

      const ax = a.x + rxA * hwA * side;
      const az = a.z + rzA * hwA * side;
      const bx = b.x + rxB * hwB * side;
      const bz = b.z + rzB * hwB * side;

      if (!isInsideOutlineZone(ax, az) || !isInsideOutlineZone(bx, bz)) {
        runU = 0;
        continue;
      }

      const segLen = Math.hypot(bx - ax, bz - az);
      const u0 = runU;
      const u1 = runU + segLen * 0.25;
      runU = u1;

      const aInX = ax - rxA * stripHalfW;
      const aInZ = az - rzA * stripHalfW;
      const aOutX = ax + rxA * stripHalfW;
      const aOutZ = az + rzA * stripHalfW;
      const bInX = bx - rxB * stripHalfW;
      const bInZ = bz - rzB * stripHalfW;
      const bOutX = bx + rxB * stripHalfW;
      const bOutZ = bz + rzB * stripHalfW;

      const yOffset = 0.028;
      const base = positions.length / 3;
      positions.push(
        aInX, sampleDeskRunHeight(aInX, aInZ) + yOffset, aInZ,
        aOutX, sampleDeskRunHeight(aOutX, aOutZ) + yOffset, aOutZ,
        bInX, sampleDeskRunHeight(bInX, bInZ) + yOffset, bInZ,
        bOutX, sampleDeskRunHeight(bOutX, bOutZ) + yOffset, bOutZ,
      );
      uvs.push(u0, 0, u0, 1, u1, 0, u1, 1);
      // CCW facing +Y: (aIn, aOut, bOut) & (aIn, bOut, bIn)
      // (aOut - aIn) = +R, (bIn - aIn) = +T => R x T = +Y upward!
      indices.push(base, base + 1, base + 3, base, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const chalkTex = createChalkLineTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: chalkTex,
    transparent: true,
    roughness: 0.92,
    metalness: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Helper to place flat painted directional chevrons conforming to surface height.
 */
function buildDirectionalChevrons(): THREE.Group {
  const group = new THREE.Group();

  const chevronShape = new THREE.Shape();
  chevronShape.moveTo(0, 1.35);
  chevronShape.lineTo(1.25, -0.45);
  chevronShape.lineTo(0.62, -0.45);
  chevronShape.lineTo(0, 0.45);
  chevronShape.lineTo(-0.62, -0.45);
  chevronShape.lineTo(-1.25, -0.45);
  chevronShape.closePath();

  const chevronBaseGeo = new THREE.ShapeGeometry(chevronShape);
  chevronBaseGeo.rotateX(-Math.PI / 2); // Tip points along -Z

  const chevronMat = new THREE.MeshStandardMaterial({
    color: '#ff922b',
    emissive: '#3d1c00',
    roughness: 0.65,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });

  const placements: Array<{ x: number; z: number; fx: number; fz: number; scale?: number }> = [
    // Bridge alignment approach (Desk 1 -> Desk 2, heading +X)
    { x: -22, z: BRIDGE_Z, fx: 1, fz: 0 },
    { x: -14, z: BRIDGE_Z, fx: 1, fz: 0, scale: 0.85 },
    // Desk 2 Hairpin #2 banked ring-binder climb, banked apex, downhill exit & Hairpin #3 cue
    { x: 25, z: -12, fx: -1, fz: 0 },
    { x: 14.4, z: 0, fx: 0, fz: 1, scale: 0.9 },
    { x: 25, z: 10, fx: 1, fz: 0 },
    { x: 64, z: 10, fx: 1, fz: 0 },
    // Folder jump approach & ramp launch cue (Desk 2 -> Desk 1, heading -X)
    { x: 24, z: JUMP_Z, fx: -1, fz: 0 },
    { x: 15, z: JUMP_Z, fx: -1, fz: 0 },
    { x: 8.6, z: JUMP_Z, fx: -1, fz: 0, scale: 1.05 },
    // Desk 1 landing strip cue
    { x: -14, z: JUMP_Z, fx: -1, fz: 0 },
  ];

  for (const p of placements) {
    const yaw = Math.atan2(-p.fx, -p.fz);
    const geo = chevronBaseGeo.clone();
    if (p.scale && p.scale !== 1) {
      geo.scale(p.scale, 1, p.scale);
    }
    geo.rotateY(yaw);
    const posAttr = geo.attributes.position!;
    for (let i = 0; i < posAttr.count; i++) {
      const wx = p.x + posAttr.getX(i);
      const wz = p.z + posAttr.getZ(i);
      posAttr.setXYZ(i, wx, sampleDeskRunHeight(wx, wz) + 0.045, wz);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, chevronMat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  chevronBaseGeo.dispose();
  return group;
}

/**
 * Builds the longer two-desk whitebox track ("Desk Run"):
 * - Two raised desk platforms separated by a 12m abyss
 * - Narrow twin-ruler bridge from Desk 1 -> Desk 2
 * - Propped folder wedge jump ramp from Desk 2 -> Desk 1
 * - 3 beveled ruler obstacles laid across straights to bounce over
 * - Soft non-blocking chalk outlines at track edges (no hard walls!)
 * - High-speed straight, 2 chicanes, and Desk 2 switchback hairpins
 */
export async function buildDeskRunTrack(): Promise<BuiltTrack> {
  await assetRegistry.loadBundle(DESK_PROPS_BUNDLE_URL);

  const group = new THREE.Group();
  const centerline = buildCenterline(560);
  const collider = new ColliderBuilder();
  const wallCollider = new ColliderBuilder();

  const checkerTex = createCheckerboardTexture('#e6eaf2', '#bcc4d4', 8, 512);
  const bridgeRulerTex = createRulerTexture('#efe5cb', '#e4d6b5', '#2a261e', 20);
  const obstacleRulerTex = createRulerTexture('#f3dc92', '#e4c973', '#292216', 14);

  // 1. Two raised desk platforms
  const desk1 = buildDeskPlatform(
    DESK1_MIN_X,
    DESK1_MAX_X,
    DESK_MIN_Z,
    DESK_MAX_Z,
    centerline,
    checkerTex,
    collider,
  );
  const desk2 = buildDeskPlatform(
    DESK2_MIN_X,
    DESK2_MAX_X,
    DESK_MIN_Z,
    DESK_MAX_Z,
    centerline,
    checkerTex,
    collider,
  );
  group.add(desk1, desk2);

  // 2. Deep dark studio floor below the desks for dramatic depth & fall readability
  const floorTex = createCheckerboardTexture('#1e2734', '#18202b', 8, 512);
  floorTex.repeat.set(22, 16);
  const floorGeo = new THREE.PlaneGeometry(460, 320);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    roughness: 0.95,
    metalness: 0.02,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.set(0, FLOOR_Y, 0);
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // 3. Narrow twin-ruler bridge (Desk 1 -> Desk 2)
  group.add(buildRulerBridge(bridgeRulerTex, collider));

  // 4. Propped folder jump ramp (Desk 2 -> Desk 1)
  group.add(buildFolderJumpRamp(collider));

  // 4b. Two interlocked A4 ring binders on Desk 2's second hairpin (banked slope toward abyss)
  group.add(buildHairpinRingBinders(centerline, checkerTex, collider));

  // 5. Beveled ruler obstacles across the track
  group.add(buildRulerObstacles(obstacleRulerTex, collider));

  // 5b. Blocked-out school-desk props around track edges & islands (swappable via userData.assetRef)
  const deskProps = buildDeskProps(DESK_RUN_PROP_PLACEMENTS, collider, wallCollider);
  group.add(deskProps.group);

  // 6. Soft chalk-style track outlines (no collision!)
  group.add(buildSoftChalkOutlines(centerline));

  // 7. Directional road chevrons
  group.add(buildDirectionalChevrons());

  // 8. Start / Finish strip & gantry on Desk 1's long West straight (heading -Z)
  const startX = -78;
  const startZ = 12;
  const startForward = new THREE.Vector3(0, 0, -1);
  const startRight = new THREE.Vector3(1, 0, 0);
  const headingYaw = 0; // -Z forward

  const startStripGeo = new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 1.92, 2.8);
  startStripGeo.rotateX(-Math.PI / 2);
  const startStripMat = new THREE.MeshStandardMaterial({
    map: createStartFinishTexture(),
    roughness: 0.65,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const startStrip = new THREE.Mesh(startStripGeo, startStripMat);
  startStrip.position.set(startX, 0.032, startZ);
  startStrip.receiveShadow = true;
  group.add(startStrip);

  const pillarGeo = new THREE.BoxGeometry(0.55, 3.2, 0.55);
  const pillarMat = new THREE.MeshStandardMaterial({ color: '#1f2430', roughness: 0.5 });
  const bannerGeo = new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 1.2, 0.55, 0.35);
  const bannerMat = new THREE.MeshStandardMaterial({
    color: '#22c55e',
    emissive: '#0c3b1e',
    roughness: 0.4,
  });
  const gantry = new THREE.Group();
  gantry.position.set(startX, 0, startZ);
  const leftPillar = new THREE.Mesh(pillarGeo, pillarMat);
  leftPillar.position.set(-(ROAD_HALF_WIDTH + 0.55), 1.6, 0);
  leftPillar.castShadow = true;
  const rightPillar = new THREE.Mesh(pillarGeo, pillarMat);
  rightPillar.position.set(ROAD_HALF_WIDTH + 0.55, 1.6, 0);
  rightPillar.castShadow = true;
  const topBar = new THREE.Mesh(bannerGeo, bannerMat);
  topBar.position.set(0, 3.1, 0);
  topBar.castShadow = true;
  gantry.add(leftPillar, rightPillar, topBar);
  group.add(gantry);

  // 9. Ordered checkpoint gates around the two-desk loop
  const makeGate = (
    index: number,
    x: number,
    z: number,
    fx: number,
    fz: number,
    halfWidth = ROAD_HALF_WIDTH + 4.2,
  ): CheckpointGate => {
    const fwd = new THREE.Vector3(fx, 0, fz).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    return {
      index,
      center: new THREE.Vector3(x, sampleDeskRunHeight(x, z), z),
      forward: fwd,
      right,
      halfWidth,
    };
  };

  const startGate: CheckpointGate = {
    index: 0,
    center: new THREE.Vector3(startX, 0, startZ),
    forward: startForward,
    right: startRight,
    halfWidth: ROAD_HALF_WIDTH + 4.0,
  };

  const checkpoints: CheckpointGate[] = [
    makeGate(1, -16, BRIDGE_Z, 1, 0, 7.5), // Desk 1 bridge approach
    makeGate(2, 18, BRIDGE_Z, 1, 0, 7.5), // Desk 2 bridge exit
    makeGate(3, 46, -12, -1, 0), // Desk 2 switchback leg 1
    makeGate(4, 50, 10, 1, 0), // Desk 2 switchback leg 2
    makeGate(5, 34, JUMP_Z, -1, 0), // Desk 2 folder jump run-up
    makeGate(6, -18, JUMP_Z, -1, 0), // Desk 1 jump landing straight
    makeGate(7, -64, 32, -0.7, 0.7), // Desk 1 chicane #2 exit
  ];

  // 10. Safe on-track respawn resolver (handles bridge falls, missed jumps, and desk drops)
  const getRespawnPoint = (lastSafePos: THREE.Vector3, fallPos: THREE.Vector3): TrackSpawn => {
    const ref =
      Number.isFinite(lastSafePos.x) && Number.isFinite(lastSafePos.z) ? lastSafePos : fallPos;

    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < centerline.length; i++) {
      const s = centerline[i]!;
      const dx = ref.x - s.x;
      const dz = ref.z - s.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    // Step slightly backwards (~2 samples) and keep walking backwards until we reach a safe sample
    const n = centerline.length;
    let idx = (bestIdx - 2 + n) % n;
    for (let step = 0; step < n; step++) {
      if (centerline[idx]!.safe) break;
      idx = (idx - 1 + n) % n;
    }

    const target = centerline[idx]!;
    const y = sampleDeskRunHeight(target.x, target.z) + 0.65;
    return {
      position: new THREE.Vector3(target.x, y, target.z),
      headingYaw: Math.atan2(-target.tx, -target.tz),
    };
  };

  const sampleOffTrack = (x: number, z: number): number => {
    // Always full grip/speed on the narrow twin-ruler bridge and the folder jump ramp
    if (sampleBridgeRulerHeight(x, z) > -Infinity) return 0;
    if (
      x >= FOLDER_LIP_X - 0.5 &&
      x <= FOLDER_ENTRY_X + 0.5 &&
      Math.abs(z - JUMP_Z) <= FOLDER_HALF_WIDTH + 0.5
    ) {
      return 0;
    }
    const dist = distanceToCenterline(x, z, centerline);
    const halfW = effectiveRoadHalfWidthAt(x, z);
    // Allow grazing the chalk outline cleanly (+0.35m), then smoothly ramp to full off-track drag over 1.55m
    const excess = dist - (halfW + 0.35);
    if (excess <= 0) return 0;
    const t = Math.min(1, excess / 1.55);
    return t * t * (3 - 2 * t);
  };

  const spawnPos = new THREE.Vector3(startX, 0.65, startZ + 2.4);
  const { vertices: groundVertices, indices: groundIndices } = collider.toColliderArrays();
  const { vertices: wallVertices, indices: wallIndices } = wallCollider.toColliderArrays();

  return {
    group,
    colliderData: {
      groundVertices,
      groundIndices,
      wallVertices,
      wallIndices,
    },
    spawn: {
      position: spawnPos,
      headingYaw,
    },
    checkpoints,
    startGate,
    previewCamera: {
      target: new THREE.Vector3(0, 0.5, 0),
      radiusX: 112,
      radiusZ: 74,
      baseHeight: 54,
      heightWave: 8,
      orbitSpeed: 0.14,
      fov: 45,
    },
    sampleHeight: (x: number, z: number) =>
      Math.max(sampleDeskRunHeight(x, z), deskProps.sampleHeight(x, z)),
    distanceToRoad: (x: number, z: number) => distanceToCenterline(x, z, centerline),
    sampleOffTrack,
    roadHalfWidth: ROAD_HALF_WIDTH,
    fallResetY: -4.2,
    respawnDelaySec: 0.7,
    getRespawnPoint,
    shadowExtent: 104,
    propAssetStats: deskProps.stats,
    dispose: () => {
      const disposedMats = new Set<THREE.Material>();
      const disposedTex = new Set<THREE.Texture>();
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          // Shared template geometries & materials live in AssetRegistry across track switches
          if (mesh.userData?.sharedAsset) return;
          mesh.geometry.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (disposedMats.has(m)) continue;
            disposedMats.add(m);
            if ('map' in m && m.map) {
              const tex = m.map as THREE.Texture;
              if (!disposedTex.has(tex)) {
                disposedTex.add(tex);
                tex.dispose();
              }
            }
            m.dispose();
          }
        }
      });
    },
  };
}
