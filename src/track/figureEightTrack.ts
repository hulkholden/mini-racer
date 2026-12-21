import * as THREE from 'three';
import type { BuiltTrack, CheckpointGate } from './trackTypes';

export type {
  BuiltTrack,
  CheckpointGate,
  TrackColliderData,
  TrackPreviewCameraConfig,
  TrackSpawn,
} from './trackTypes';

// Parametric figure-8 (Gerono lemniscate)
// x(t) = A * sin(t), z(t) = (B / 2) * sin(2t)
// Crosses (0, 0) at exact 90 degrees when A == B!
const TRACK_A = 48;
const TRACK_B = 48;
const ROAD_HALF_WIDTH = 5.6;
const CURB_WIDTH = 0.85;
const WALL_HEIGHT = 1.25;
const WALL_THICKNESS = 0.7;

// Central 4-way jump mound parameters at (0, 0)
const JUMP_RADIUS = 10.5;
const JUMP_CREST_RADIUS = 1.65;
const JUMP_HEIGHT = 1.48;

interface CenterPoint {
  x: number;
  z: number;
  tx: number;
  tz: number;
  t: number;
}

function evalFigure8Point(t: number): CenterPoint {
  const x = TRACK_A * Math.sin(t);
  const z = (TRACK_B * 0.5) * Math.sin(2 * t);
  const dx = TRACK_A * Math.cos(t);
  const dz = TRACK_B * Math.cos(2 * t);
  const len = Math.hypot(dx, dz) || 1;
  return { x, z, tx: dx / len, tz: dz / len, t };
}

function buildCenterline(samples = 280): CenterPoint[] {
  const pts: CenterPoint[] = [];
  for (let i = 0; i < samples; i++) {
    pts.push(evalFigure8Point((i / samples) * Math.PI * 2));
  }
  return pts;
}

/**
 * Smooth 4-way jump mound centered at the (0,0) figure-8 intersection.
 * Rises with zero slope at the outer apron (no bumper snag!), steepens to ~15 deg
 * approaching the central lip so fast cars launch cleanly across the intersection,
 * then gently rounds over the central crest so slow cars never get stuck.
 */
export function sampleTrackHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r >= JUMP_RADIUS) return 0;
  if (r <= JUMP_CREST_RADIUS) {
    // Gentle dome cap across the very top
    const u = r / JUMP_CREST_RADIUS;
    return JUMP_HEIGHT * (1 - 0.06 * u * u);
  }
  const u = (JUMP_RADIUS - r) / (JUMP_RADIUS - JUMP_CREST_RADIUS); // 0 at outer edge -> 1 at lip
  // Smooth start (zero derivative at u=0) that stays crisp at the launch lip (u -> 1)
  const ramp = Math.pow(u, 1.55);
  // Subtle rounding only in the final 10% before crest
  const lipBlend = u > 0.9 ? 1 - 0.06 * Math.pow((u - 0.9) / 0.1, 2) : 1;
  return JUMP_HEIGHT * ramp * lipBlend;
}

function distanceToCenterline(x: number, z: number, centerline: CenterPoint[]): number {
  let minSq = Infinity;
  const n = centerline.length;
  for (let i = 0; i < n; i++) {
    const a = centerline[i];
    const b = centerline[(i + 1) % n];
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

/**
 * Generates a high-contrast retro checkerboard canvas texture for the road and arena.
 */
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

/**
 * Generates a crisp start/finish checkered banner texture.
 */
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

interface Seg2D {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/**
 * Extracts closed contour polylines at iso-value = 0 via Marching Squares,
 * then smooths them gently with Chaikin corner cutting so walls glide smoothly!
 */
function extractSdfContours(
  sdfGrid: Float32Array,
  nx: number,
  nz: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): Array<Array<{ x: number; z: number }>> {
  const segments: Seg2D[] = [];
  const dx = (maxX - minX) / (nx - 1);
  const dz = (maxZ - minZ) / (nz - 1);

  const interp = (v0: number, v1: number): number => {
    const denom = v1 - v0;
    if (Math.abs(denom) < 1e-6) return 0.5;
    return Math.max(0, Math.min(1, -v0 / denom));
  };

  for (let iz = 0; iz < nz - 1; iz++) {
    const z0 = minZ + iz * dz;
    const z1 = z0 + dz;
    for (let ix = 0; ix < nx - 1; ix++) {
      const x0 = minX + ix * dx;
      const x1 = x0 + dx;

      // Corners: 0=BL(x0,z0), 1=BR(x1,z0), 2=TR(x1,z1), 3=TL(x0,z1)
      const v0 = sdfGrid[iz * nx + ix];
      const v1 = sdfGrid[iz * nx + (ix + 1)];
      const v2 = sdfGrid[(iz + 1) * nx + (ix + 1)];
      const v3 = sdfGrid[(iz + 1) * nx + ix];

      const mask =
        (v0 > 0 ? 1 : 0) |
        (v1 > 0 ? 2 : 0) |
        (v2 > 0 ? 4 : 0) |
        (v3 > 0 ? 8 : 0);

      if (mask === 0 || mask === 15) continue;

      const e0 = { x: x0 + interp(v0, v1) * dx, z: z0 }; // bottom
      const e1 = { x: x1, z: z0 + interp(v1, v2) * dz }; // right
      const e2 = { x: x0 + interp(v3, v2) * dx, z: z1 }; // top
      const e3 = { x: x0, z: z0 + interp(v0, v3) * dz }; // left

      const addSeg = (a: { x: number; z: number }, b: { x: number; z: number }) => {
        segments.push({ x0: a.x, z0: a.z, x1: b.x, z1: b.z });
      };

      switch (mask) {
        case 1:
        case 14:
          addSeg(e3, e0);
          break;
        case 2:
        case 13:
          addSeg(e0, e1);
          break;
        case 3:
        case 12:
          addSeg(e3, e1);
          break;
        case 4:
        case 11:
          addSeg(e1, e2);
          break;
        case 5: {
          const avg = 0.25 * (v0 + v1 + v2 + v3);
          if (avg > 0) {
            addSeg(e3, e2);
            addSeg(e0, e1);
          } else {
            addSeg(e3, e0);
            addSeg(e1, e2);
          }
          break;
        }
        case 6:
        case 9:
          addSeg(e0, e2);
          break;
        case 7:
        case 8:
          addSeg(e3, e2);
          break;
        case 10: {
          const avg = 0.25 * (v0 + v1 + v2 + v3);
          if (avg > 0) {
            addSeg(e3, e0);
            addSeg(e1, e2);
          } else {
            addSeg(e3, e2);
            addSeg(e0, e1);
          }
          break;
        }
      }
    }
  }

  // Stitch segments into closed loops using spatial bucket quantization
  const quantKey = (x: number, z: number) => `${Math.round(x * 100)},${Math.round(z * 100)}`;
  const adj = new Map<string, Array<{ segIdx: number; end: 0 | 1 }>>();

  const register = (key: string, segIdx: number, end: 0 | 1) => {
    let list = adj.get(key);
    if (!list) {
      list = [];
      adj.set(key, list);
    }
    list.push({ segIdx, end });
  };

  segments.forEach((s, idx) => {
    register(quantKey(s.x0, s.z0), idx, 0);
    register(quantKey(s.x1, s.z1), idx, 1);
  });

  const visited = new Uint8Array(segments.length);
  const loops: Array<Array<{ x: number; z: number }>> = [];

  for (let i = 0; i < segments.length; i++) {
    if (visited[i]) continue;
    visited[i] = 1;
    const loop: Array<{ x: number; z: number }> = [
      { x: segments[i].x0, z: segments[i].z0 },
      { x: segments[i].x1, z: segments[i].z1 },
    ];

    let extended = true;
    while (extended) {
      extended = false;
      const tail = loop[loop.length - 1];
      const candidates = adj.get(quantKey(tail.x, tail.z));
      if (!candidates) break;
      for (const c of candidates) {
        if (visited[c.segIdx]) continue;
        visited[c.segIdx] = 1;
        const s = segments[c.segIdx];
        const nextPt = c.end === 0 ? { x: s.x1, z: s.z1 } : { x: s.x0, z: s.z0 };
        loop.push(nextPt);
        extended = true;
        break;
      }
    }

    // Remove duplicate closing point if present
    if (loop.length > 3) {
      const first = loop[0];
      const last = loop[loop.length - 1];
      if (Math.hypot(first.x - last.x, first.z - last.z) < 0.05) {
        loop.pop();
      }
      loops.push(loop);
    }
  }

  // Smooth and resample each loop to uniform ~1.2m spacing so wall collisions are silky smooth
  return loops.map((raw) => {
    let pts = raw;
    // 4 rounds of Chaikin smoothing so even the 4 figure-8 crossing corners are smooth arcs
    for (let iter = 0; iter < 4; iter++) {
      const next: Array<{ x: number; z: number }> = [];
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        next.push({ x: 0.75 * a.x + 0.25 * b.x, z: 0.75 * a.z + 0.25 * b.z });
        next.push({ x: 0.25 * a.x + 0.75 * b.x, z: 0.25 * a.z + 0.75 * b.z });
      }
      pts = next;
    }

    // Resample to ~1.35m uniform segments
    const resampled: Array<{ x: number; z: number }> = [];
    const targetStep = 1.35;
    let totalLen = 0;
    const cumLen: number[] = [0];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      totalLen += Math.hypot(b.x - a.x, b.z - a.z);
      cumLen.push(totalLen);
    }
    const count = Math.max(12, Math.round(totalLen / targetStep));
    const step = totalLen / count;
    let seg = 0;
    for (let k = 0; k < count; k++) {
      const d = k * step;
      while (seg < pts.length - 1 && cumLen[seg + 1] < d) seg++;
      const a = pts[seg];
      const b = pts[(seg + 1) % pts.length];
      const segLen = cumLen[seg + 1] - cumLen[seg] || 1;
      const frac = (d - cumLen[seg]) / segLen;
      resampled.push({
        x: a.x + (b.x - a.x) * frac,
        z: a.z + (b.z - a.z) * frac,
      });
    }
    return resampled;
  });
}

/**
 * Ensures each barrier loop's outward normal points AWAY from the road (into higher SDF).
 */
function buildExtrudedBarrierGeometry(
  loops: Array<Array<{ x: number; z: number }>>,
  centerline: CenterPoint[],
): {
  visualMesh: THREE.Mesh;
  wallVertices: Float32Array;
  wallIndices: Uint32Array;
} {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Separate physics-only wall mesh: smooth, tall inner vertical faces only
  // (no top ledges or outer seams for the car hull to catch on!)
  const colPositions: number[] = [];
  const colIndices: number[] = [];
  let colVertOffset = 0;

  const pushColliderQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    colPositions.push(...a, ...b, ...c, ...d);
    colIndices.push(colVertOffset, colVertOffset + 1, colVertOffset + 2);
    colIndices.push(colVertOffset, colVertOffset + 2, colVertOffset + 3);
    colVertOffset += 4;
  };

  const colRed = new THREE.Color('#e63946');
  const colWhite = new THREE.Color('#f4f6fa');
  const colTop = new THREE.Color('#252b38');

  let vertOffset = 0;

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    n: [number, number, number],
    col: THREE.Color,
  ) => {
    positions.push(...a, ...b, ...c, ...d);
    normals.push(...n, ...n, ...n, ...n);
    colors.push(
      col.r, col.g, col.b,
      col.r, col.g, col.b,
      col.r, col.g, col.b,
      col.r, col.g, col.b,
    );
    indices.push(vertOffset, vertOffset + 1, vertOffset + 2);
    indices.push(vertOffset, vertOffset + 2, vertOffset + 3);
    vertOffset += 4;
  };

  for (const loop of loops) {
    const n = loop.length;
    // Compute outward normal per vertex (pointing away from road, i.e. increasing distanceToCenterline)
    const outNormals: Array<{ nx: number; nz: number }> = [];
    for (let i = 0; i < n; i++) {
      const prev = loop[(i - 1 + n) % n];
      const next = loop[(i + 1) % n];
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const len = Math.hypot(tx, tz) || 1;
      let nx = -tz / len;
      let nz = tx / len;
      // Check which side has larger SDF (away from road)
      const p = loop[i];
      const dPlus = distanceToCenterline(p.x + nx * 0.4, p.z + nz * 0.4, centerline);
      const dMinus = distanceToCenterline(p.x - nx * 0.4, p.z - nz * 0.4, centerline);
      if (dMinus > dPlus) {
        nx = -nx;
        nz = -nz;
      }
      outNormals.push({ nx, nz });
    }

    for (let i = 0; i < n; i++) {
      const iNext = (i + 1) % n;
      const p0 = loop[i];
      const p1 = loop[iNext];
      const n0 = outNormals[i];
      const n1 = outNormals[iNext];

      const y0Base = sampleTrackHeight(p0.x, p0.z) - 0.15;
      const y1Base = sampleTrackHeight(p1.x, p1.z) - 0.15;
      const y0Top = sampleTrackHeight(p0.x, p0.z) + WALL_HEIGHT;
      const y1Top = sampleTrackHeight(p1.x, p1.z) + WALL_HEIGHT;

      // Inner face (road-facing)
      const i0b: [number, number, number] = [p0.x, y0Base, p0.z];
      const i1b: [number, number, number] = [p1.x, y1Base, p1.z];
      const i1t: [number, number, number] = [p1.x, y1Top, p1.z];
      const i0t: [number, number, number] = [p0.x, y0Top, p0.z];

      // Outer face (offset outward by WALL_THICKNESS)
      const o0b: [number, number, number] = [
        p0.x + n0.nx * WALL_THICKNESS,
        y0Base,
        p0.z + n0.nz * WALL_THICKNESS,
      ];
      const o1b: [number, number, number] = [
        p1.x + n1.nx * WALL_THICKNESS,
        y1Base,
        p1.z + n1.nz * WALL_THICKNESS,
      ];
      const o1t: [number, number, number] = [
        p1.x + n1.nx * WALL_THICKNESS,
        y1Top,
        p1.z + n1.nz * WALL_THICKNESS,
      ];
      const o0t: [number, number, number] = [
        p0.x + n0.nx * WALL_THICKNESS,
        y0Top,
        p0.z + n0.nz * WALL_THICKNESS,
      ];

      // Alternating red & white arcade curb colors every 2 segments
      const stripeCol = Math.floor(i / 2) % 2 === 0 ? colRed : colWhite;

      const avgOutX = (n0.nx + n1.nx) * 0.5;
      const avgOutZ = (n0.nz + n1.nz) * 0.5;
      const avgLen = Math.hypot(avgOutX, avgOutZ) || 1;
      const onx = avgOutX / avgLen;
      const onz = avgOutZ / avgLen;

      // Determine winding so road-facing quad faces inward (-onx, 0, -onz)
      const segX = p1.x - p0.x;
      const segZ = p1.z - p0.z;
      // Cross((segX, 0, segZ), (0, 1, 0)) = (-segZ, 0, segX)
      const crossDotInward = (-segZ) * (-onx) + segX * (-onz);

      // Smooth tall physics inner-face quad (y = -1.0 .. +3.6) with zero top cap ledges
      const c0b: [number, number, number] = [p0.x, -1.0, p0.z];
      const c1b: [number, number, number] = [p1.x, -1.0, p1.z];
      const c1t: [number, number, number] = [p1.x, 3.6, p1.z];
      const c0t: [number, number, number] = [p0.x, 3.6, p0.z];

      if (crossDotInward >= 0) {
        pushQuad(i0b, i1b, i1t, i0t, [-onx, 0, -onz], stripeCol);
        pushQuad(o1b, o0b, o0t, o1t, [onx, 0, onz], stripeCol);
        pushQuad(i0t, i1t, o1t, o0t, [0, 1, 0], colTop);
        pushColliderQuad(c0b, c1b, c1t, c0t);
      } else {
        pushQuad(i1b, i0b, i0t, i1t, [-onx, 0, -onz], stripeCol);
        pushQuad(o0b, o1b, o1t, o0t, [onx, 0, onz], stripeCol);
        pushQuad(i1t, i0t, o0t, o1t, [0, 1, 0], colTop);
        pushColliderQuad(c1b, c0b, c0t, c1t);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  const posArr = new Float32Array(positions);
  const idxArr = new Uint32Array(indices);
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  geo.setIndex(new THREE.BufferAttribute(idxArr, 1));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.08,
  });

  const visualMesh = new THREE.Mesh(geo, mat);
  visualMesh.castShadow = true;
  visualMesh.receiveShadow = true;

  return {
    visualMesh,
    wallVertices: new Float32Array(colPositions),
    wallIndices: new Uint32Array(colIndices),
  };
}

/**
 * Builds the entire Figure-8 prototype track:
 * - Single continuous triangulated ground heightfield with crisp checkerboard coloring
 *   (road surface vs curb trim vs outer tabletop surround + painted jump zone highlight)
 * - Smooth SDF-derived raised arcade guardrails with zero seams at the X-crossing
 * - Start/Finish checkered strip & directional chevrons
 * - Ordered checkpoints for full-lap figure-8 validation
 */
export function buildFigureEightTrack(): BuiltTrack {
  const group = new THREE.Group();
  const centerline = buildCenterline(280);

  // 1. Build unified ground mesh (136m x 88m) at crisp resolution (~0.8m cell near arena)
  const minX = -68;
  const maxX = 68;
  const minZ = -44;
  const maxZ = 44;
  const nx = 171;
  const nz = 111;

  const vertCount = nx * nz;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const sdfGrid = new Float32Array(vertCount);

  const cRoad = new THREE.Color('#ffffff'); // multiplied with checkerboard texture
  const cJump = new THREE.Color('#ffe08a'); // warm arcade highlight on the central jump mound
  const cCurb = new THREE.Color('#d8dce8');
  const cOuter = new THREE.Color('#3d5a47'); // subtle muted tabletop-green surround

  for (let iz = 0; iz < nz; iz++) {
    const vz = iz / (nz - 1);
    const z = minZ + vz * (maxZ - minZ);
    for (let ix = 0; ix < nx; ix++) {
      const vx = ix / (nx - 1);
      const x = minX + vx * (maxX - minX);
      const idx = iz * nx + ix;

      const y = sampleTrackHeight(x, z);
      const dist = distanceToCenterline(x, z, centerline);
      sdfGrid[idx] = dist - ROAD_HALF_WIDTH;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      // World-space UV so checkerboard tiles are crisp ~2.5m squares
      uvs[idx * 2] = x / 20;
      uvs[idx * 2 + 1] = z / 20;

      let col = cOuter;
      if (dist <= ROAD_HALF_WIDTH) {
        const rCenter = Math.hypot(x, z);
        if (rCenter < JUMP_RADIUS) {
          const blend = Math.min(1, y / JUMP_HEIGHT);
          col = cRoad.clone().lerp(cJump, blend * 0.72);
        } else {
          col = cRoad;
        }
      } else if (dist <= ROAD_HALF_WIDTH + CURB_WIDTH) {
        col = cCurb;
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

  const groundGeo = new THREE.BufferGeometry();
  groundGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  groundGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  groundGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  groundGeo.setIndex(new THREE.BufferAttribute(indices, 1));
  groundGeo.computeVertexNormals();

  const checkerTex = createCheckerboardTexture('#e6eaf2', '#bcc4d4', 8, 512);
  const groundMat = new THREE.MeshStandardMaterial({
    map: checkerTex,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.04,
  });

  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.receiveShadow = true;
  group.add(groundMesh);

  // 2. Extract seamless figure-8 barrier loops from SDF and extrude walls
  const loops = extractSdfContours(sdfGrid, nx, nz, minX, maxX, minZ, maxZ);
  const { visualMesh: wallMesh, wallVertices, wallIndices } = buildExtrudedBarrierGeometry(
    loops,
    centerline,
  );
  group.add(wallMesh);

  // 3. Start / Finish line & spawn point on the right-lobe apex (t = 0.5 * PI -> x = +48, z = 0, heading -Z)
  // Wait: let's place Start/Finish on the clean straightaway approaching the jump!
  // At t = 1.72 * PI (heading toward the crossing from bottom-left lobe), the car gets an immediate
  // run-up straight toward the figure-8 jump right off the start!
  const startT = Math.PI * 1.76;
  const startPt = evalFigure8Point(startT);
  const startForward = new THREE.Vector3(startPt.tx, 0, startPt.tz).normalize();
  const startRight = new THREE.Vector3(-startForward.z, 0, startForward.x);
  const startY = sampleTrackHeight(startPt.x, startPt.z);

  // Three.js car forward is -Z when yaw = 0, rotated by yaw around +Y:
  // forward(yaw) = (-sin(yaw), 0, -cos(yaw)) => yaw = atan2(-fx, -fz)
  const headingYaw = Math.atan2(-startForward.x, -startForward.z);

  const startStripGeo = new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 1.94, 2.8);
  startStripGeo.rotateX(-Math.PI / 2);
  const startStripMat = new THREE.MeshStandardMaterial({
    map: createStartFinishTexture(),
    roughness: 0.65,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const startStrip = new THREE.Mesh(startStripGeo, startStripMat);
  startStrip.position.set(startPt.x, startY + 0.03, startPt.z);
  startStrip.rotation.y = headingYaw;
  startStrip.receiveShadow = true;
  group.add(startStrip);

  // Subtle start/finish gantry pillars on either side of the line for visual landmarking
  const pillarGeo = new THREE.BoxGeometry(0.55, 3.2, 0.55);
  const pillarMat = new THREE.MeshStandardMaterial({ color: '#1f2430', roughness: 0.5 });
  const bannerGeo = new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 1.0, 0.55, 0.35);
  const bannerMat = new THREE.MeshStandardMaterial({
    color: '#ff4d42',
    emissive: '#66120c',
    roughness: 0.4,
  });
  const gantry = new THREE.Group();
  gantry.position.set(startPt.x, startY, startPt.z);
  gantry.rotation.y = headingYaw;

  const leftPillar = new THREE.Mesh(pillarGeo, pillarMat);
  leftPillar.position.set(-(ROAD_HALF_WIDTH + 0.45), 1.6, 0);
  leftPillar.castShadow = true;
  const rightPillar = new THREE.Mesh(pillarGeo, pillarMat);
  rightPillar.position.set(ROAD_HALF_WIDTH + 0.45, 1.6, 0);
  rightPillar.castShadow = true;
  const topBar = new THREE.Mesh(bannerGeo, bannerMat);
  topBar.position.set(0, 3.1, 0);
  topBar.castShadow = true;
  gantry.add(leftPillar, rightPillar, topBar);
  group.add(gantry);

  // 4. Crisp flat road chevron markers on the forward approaches to the central jump
  const chevronShape = new THREE.Shape();
  // 2D shape in XY (after rotateX(-PI/2): +Y becomes -Z forward!)
  chevronShape.moveTo(0, 1.35); // front tip
  chevronShape.lineTo(1.25, -0.45); // right outer wing
  chevronShape.lineTo(0.62, -0.45); // right inner corner
  chevronShape.lineTo(0, 0.45); // inner notch
  chevronShape.lineTo(-0.62, -0.45); // left inner corner
  chevronShape.lineTo(-1.25, -0.45); // left outer wing
  chevronShape.closePath();

  const chevronBaseGeo = new THREE.ShapeGeometry(chevronShape);
  chevronBaseGeo.rotateX(-Math.PI / 2); // Lie flat in XZ with tip pointing along -Z and normal +Y

  const chevronMat = new THREE.MeshStandardMaterial({
    color: '#ff922b',
    emissive: '#3d1c00',
    roughness: 0.65,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });

  // Place crisp painted chevrons along both forward approaches to the (0,0) jump
  for (const approachT of [Math.PI * 1.92, Math.PI * 0.92]) {
    const pt = evalFigure8Point(approachT);
    const yaw = Math.atan2(-pt.tx, -pt.tz);
    const geo = chevronBaseGeo.clone();
    geo.rotateY(yaw);
    // Conform each vertex directly to the exact track/ramp surface height
    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const wx = pt.x + posAttr.getX(i);
      const wz = pt.z + posAttr.getZ(i);
      posAttr.setXYZ(i, wx, sampleTrackHeight(wx, wz) + 0.045, wz);
    }
    geo.computeVertexNormals();
    const marker = new THREE.Mesh(geo, chevronMat);
    marker.receiveShadow = true;
    group.add(marker);
  }

  // 5. Ordered checkpoint gates around the figure-8 (ensures full figure-8 lap!)
  // Start is at 1.76*PI -> Crosses (0,0) at 2.0*PI (0) -> Right lobe apex at 0.5*PI
  // -> Crosses (0,0) at 1.0*PI -> Left lobe apex at 1.5*PI -> back to 1.76*PI!
  const makeGate = (index: number, t: number): CheckpointGate => {
    const p = evalFigure8Point(t);
    const fwd = new THREE.Vector3(p.tx, 0, p.tz).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    return {
      index,
      center: new THREE.Vector3(p.x, sampleTrackHeight(p.x, p.z), p.z),
      forward: fwd,
      right,
      halfWidth: ROAD_HALF_WIDTH + 1.5,
    };
  };

  const startGate = makeGate(0, startT);
  const checkpoints: CheckpointGate[] = [
    makeGate(1, Math.PI * 0.5), // Right lobe outer apex
    makeGate(2, Math.PI * 1.0), // Second pass through central jump
    makeGate(3, Math.PI * 1.5), // Left lobe outer apex
  ];

  // Spawn car slightly behind start line so lap starts cleanly on launch or right at line
  const spawnPos = new THREE.Vector3(
    startPt.x - startForward.x * 2.2,
    startY + 0.65,
    startPt.z - startForward.z * 2.2,
  );

  return {
    group,
    colliderData: {
      groundVertices: positions,
      groundIndices: indices,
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
      target: new THREE.Vector3(0, 1.0, 0),
      radiusX: 72,
      radiusZ: 54,
      baseHeight: 36,
      heightWave: 7,
      orbitSpeed: 0.16,
      fov: 44,
    },
    sampleHeight: sampleTrackHeight,
    distanceToRoad: (x: number, z: number) => distanceToCenterline(x, z, centerline),
    roadHalfWidth: ROAD_HALF_WIDTH,
    dispose: () => {
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.geometry.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if ('map' in m && m.map) (m.map as THREE.Texture).dispose();
            m.dispose();
          }
        }
      });
    },
  };
}
