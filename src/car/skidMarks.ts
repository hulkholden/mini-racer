import * as THREE from 'three';

const Y_OFFSET = 0.052; // Clears road surface (0), start strip (0.03), and chevrons (0.045)
const V_REPEAT_PER_METER = 0.85;
const MIN_VISIBLE_STEP = 0.03;
const MAX_SEG_LEN = 0.26;
const MIN_TURN_SEG_LEN = 0.11;
const TURN_COMMIT_COS = 0.996; // ~5.1 deg heading change triggers early commit on tight arcs
const SHARP_BREAK_COS = 0.65; // ~49 deg single-step snap (e.g. wall bounce) cleanly breaks strip
const MAX_STEP_JUMP = 2.5;
const FADE_IN_RATE = 13.0; // 0 -> 1 in ~0.08s
const FADE_OUT_RATE = 8.5; // 1 -> 0 in ~0.12s
const TAIL_FADE_SLOTS = 24;

interface WheelStripState {
  active: boolean;
  hasLiveQuad: boolean;
  liveSlot: number;
  liveEpoch: number;
  prevSlot: number;
  prevEpoch: number;
  hasPrevDir: boolean;
  prevDirX: number;
  prevDirZ: number;
  anchorX: number;
  anchorZ: number;
  trailLX: number;
  trailLY: number;
  trailLZ: number;
  trailRX: number;
  trailRY: number;
  trailRZ: number;
  trailAlpha: number;
  trailV: number;
  lastX: number;
  lastZ: number;
  intensity: number;
}

function createEmptyChannel(): WheelStripState {
  return {
    active: false,
    hasLiveQuad: false,
    liveSlot: -1,
    liveEpoch: 0,
    prevSlot: -1,
    prevEpoch: 0,
    hasPrevDir: false,
    prevDirX: 0,
    prevDirZ: -1,
    anchorX: 0,
    anchorZ: 0,
    trailLX: 0,
    trailLY: 0,
    trailLZ: 0,
    trailRX: 0,
    trailRY: 0,
    trailRZ: 0,
    trailAlpha: 0,
    trailV: 0,
    lastX: 0,
    lastZ: 0,
    intensity: 0,
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates a softly feathered tire contact-patch alpha texture with subtle
 * shoulder weight, tread grooves, and seamlessly tiling longitudinal rubber grain.
 */
function createSkidTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const tauV = v * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const edgeL = smoothstep(0.0, 0.14, u);
      const edgeR = smoothstep(0.0, 0.14, 1.0 - u);
      const edgeMask = edgeL * edgeR;

      const centered = Math.abs(u - 0.5) * 2;
      const shoulder = 0.88 + 0.12 * Math.exp(-Math.pow((centered - 0.52) / 0.28, 2));

      // Subtle longitudinal tread grooves
      const g0 = 1 - 0.18 * Math.exp(-Math.pow((u - 0.5) / 0.032, 2));
      const g1 = 1 - 0.14 * Math.exp(-Math.pow((u - 0.3) / 0.026, 2));
      const g2 = 1 - 0.14 * Math.exp(-Math.pow((u - 0.7) / 0.026, 2));

      // Seamless tileable rubber/asphalt micro-grain along V
      const wave =
        0.5 +
        0.24 * Math.sin(tauV * 2 + u * 5.0) +
        0.16 * Math.sin(tauV * 5 - u * 9.0) +
        0.1 * Math.cos(tauV * 9 + u * 13.0);
      const grain = 0.91 + 0.09 * wave;

      const alpha = Math.max(0, Math.min(1, edgeMask * shoulder * g0 * g1 * g2 * grain));
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Continuous ribbon skidmark renderer backed by a single dynamic quad ring-buffer.
 * Adjacent segments share exact mitered seam vertices (zero alpha-overlap banding,
 * zero corner gaps), conform to 3D track elevation across both tire edges, and fade
 * smoothly at strip starts, ends, and oldest ring-buffer tails.
 */
export class SkidMarkSystem {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly texture: THREE.CanvasTexture;
  private readonly maxSegments: number;
  private readonly channels: WheelStripState[];

  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;
  private readonly colors: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly uvAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;

  private readonly segAlpha0: Float32Array;
  private readonly segAlpha1: Float32Array;
  private readonly slotEpochs: Uint32Array;

  private cursor = 0;
  private activeCount = 0;
  private writeEpoch = 1;
  private dirty = false;

  constructor(maxSegments = 2400, channelCount = 2) {
    this.maxSegments = maxSegments;
    this.channels = Array.from({ length: channelCount }, () => createEmptyChannel());

    const vertexCount = maxSegments * 4;
    this.positions = new Float32Array(vertexCount * 3);
    this.uvs = new Float32Array(vertexCount * 2);
    this.colors = new Float32Array(vertexCount * 4);
    this.segAlpha0 = new Float32Array(maxSegments);
    this.segAlpha1 = new Float32Array(maxSegments);
    this.slotEpochs = new Uint32Array(maxSegments);

    // Initialize vertex RGB to 1.0 once; runtime updates write only per-vertex alpha.
    for (let i = 0; i < vertexCount; i++) {
      this.colors[i * 4] = 1;
      this.colors[i * 4 + 1] = 1;
      this.colors[i * 4 + 2] = 1;
      this.colors[i * 4 + 3] = 0;
    }

    const indexArray =
      vertexCount <= 65535 ? new Uint16Array(maxSegments * 6) : new Uint32Array(maxSegments * 6);
    for (let q = 0; q < maxSegments; q++) {
      const v0 = q * 4;
      const i0 = q * 6;
      // CCW winding facing +Y up: (v0=backL, v1=backR, v2=frontL, v3=frontR)
      indexArray[i0] = v0;
      indexArray[i0 + 1] = v0 + 1;
      indexArray[i0 + 2] = v0 + 2;
      indexArray[i0 + 3] = v0 + 1;
      indexArray[i0 + 4] = v0 + 3;
      indexArray[i0 + 5] = v0 + 2;
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.uvAttr = new THREE.BufferAttribute(this.uvs, 2);
    this.colorAttr = new THREE.BufferAttribute(this.colors, 4);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.uvAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('uv', this.uvAttr);
    this.geometry.setAttribute('color', this.colorAttr);
    this.geometry.setIndex(new THREE.BufferAttribute(indexArray, 1));
    this.geometry.setDrawRange(0, 0);

    this.texture = createSkidTexture();
    this.material = new THREE.MeshBasicMaterial({
      color: 0x151820,
      map: this.texture,
      vertexColors: true,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /**
   * Advances a single wheel's continuous ribbon strip to `(x, z)`.
   * Pass `targetIntensity > 0` while drifting; pass `0` while still grounded & rolling
   * to let active strips feather smoothly out to zero alpha.
   */
  updateChannel(
    channel: number,
    x: number,
    z: number,
    width: number,
    targetIntensity: number,
    dt: number,
    sampleHeight: (x: number, z: number) => number,
  ): void {
    const ch = this.channels[channel];
    if (!ch) return;

    const clampedTarget = Math.max(0, Math.min(1, targetIntensity));

    if (!ch.active) {
      if (clampedTarget <= 0) return;
      this.beginChannel(ch, x, z);
      return;
    }

    // Break strip cleanly on sudden teleport / respawn discontinuities
    const jumpDist = Math.hypot(x - ch.lastX, z - ch.lastZ);
    if (jumpDist > MAX_STEP_JUMP) {
      this.endChannel(channel);
      if (clampedTarget > 0) {
        this.beginChannel(ch, x, z);
      }
      return;
    }

    ch.lastX = x;
    ch.lastZ = z;

    if (clampedTarget > ch.intensity) {
      ch.intensity = Math.min(clampedTarget, ch.intensity + dt * FADE_IN_RATE);
    } else {
      ch.intensity = Math.max(clampedTarget, ch.intensity - dt * FADE_OUT_RATE);
    }

    const dx = x - ch.anchorX;
    const dz = z - ch.anchorZ;
    const dist = Math.hypot(dx, dz);

    if (dist < MIN_VISIBLE_STEP) {
      if (clampedTarget <= 0 && ch.intensity <= 0.004) {
        this.endChannel(channel);
      }
      return;
    }

    const dirX = dx / dist;
    const dirZ = dz / dist;
    const rightX = -dirZ;
    const rightZ = dirX;

    // Break cleanly on sudden direction snaps (e.g. wall bounce) instead of forming sharp miter elbows
    if (ch.hasPrevDir) {
      const dot = ch.prevDirX * dirX + ch.prevDirZ * dirZ;
      if (dot < SHARP_BREAK_COS) {
        this.endChannel(channel);
        if (clampedTarget > 0) {
          this.beginChannel(ch, x, z);
        }
        return;
      }
    }

    const hw = width * 0.5;
    const currLX = x - rightX * hw;
    const currLZ = z - rightZ * hw;
    const currLY = sampleHeight(currLX, currLZ) + Y_OFFSET;
    const currRX = x + rightX * hw;
    const currRZ = z + rightZ * hw;
    const currRY = sampleHeight(currRX, currRZ) + Y_OFFSET;
    const currV = ch.trailV + dist * V_REPEAT_PER_METER;
    const fadingDone = clampedTarget <= 0 && ch.intensity <= 0.004;
    const currAlpha = fadingDone ? 0 : ch.intensity;

    if (!ch.hasPrevDir) {
      // First quad of a new strip: align trailing edge squarely perpendicular to travel direction
      ch.trailLX = ch.anchorX - rightX * hw;
      ch.trailLZ = ch.anchorZ - rightZ * hw;
      ch.trailLY = sampleHeight(ch.trailLX, ch.trailLZ) + Y_OFFSET;
      ch.trailRX = ch.anchorX + rightX * hw;
      ch.trailRZ = ch.anchorZ + rightZ * hw;
      ch.trailRY = sampleHeight(ch.trailRX, ch.trailRZ) + Y_OFFSET;
    } else {
      // Miter the shared seam at anchor between previous segment and current live segment
      const prevRightX = -ch.prevDirZ;
      const prevRightZ = ch.prevDirX;
      const bx = prevRightX + rightX;
      const bz = prevRightZ + rightZ;
      const bLen = Math.hypot(bx, bz);
      if (bLen > 1e-4) {
        const mx = bx / bLen;
        const mz = bz / bLen;
        const cosHalf = mx * rightX + mz * rightZ;
        const miterScale = Math.min(1.3, 1 / Math.max(0.75, cosHalf));
        const mhw = hw * miterScale;

        ch.trailLX = ch.anchorX - mx * mhw;
        ch.trailLZ = ch.anchorZ - mz * mhw;
        ch.trailLY = sampleHeight(ch.trailLX, ch.trailLZ) + Y_OFFSET;
        ch.trailRX = ch.anchorX + mx * mhw;
        ch.trailRZ = ch.anchorZ + mz * mhw;
        ch.trailRY = sampleHeight(ch.trailRX, ch.trailRZ) + Y_OFFSET;

        if (ch.prevSlot >= 0 && this.slotEpochs[ch.prevSlot] === ch.prevEpoch) {
          this.writeQuadLeadingPositions(
            ch.prevSlot,
            ch.trailLX,
            ch.trailLY,
            ch.trailLZ,
            ch.trailRX,
            ch.trailRY,
            ch.trailRZ,
          );
        }
      }
    }

    if (!ch.hasLiveQuad || ch.liveSlot < 0 || this.slotEpochs[ch.liveSlot] !== ch.liveEpoch) {
      ch.liveSlot = this.allocSlot();
      ch.liveEpoch = this.slotEpochs[ch.liveSlot]!;
      ch.hasLiveQuad = true;
    }

    this.writeQuad(
      ch.liveSlot,
      ch.trailLX,
      ch.trailLY,
      ch.trailLZ,
      ch.trailRX,
      ch.trailRY,
      ch.trailRZ,
      ch.trailV,
      ch.trailAlpha,
      currLX,
      currLY,
      currLZ,
      currRX,
      currRY,
      currRZ,
      currV,
      currAlpha,
    );

    if (fadingDone) {
      this.resetChannel(ch);
      return;
    }

    const turned = ch.hasPrevDir && ch.prevDirX * dirX + ch.prevDirZ * dirZ < TURN_COMMIT_COS;
    if (dist >= MAX_SEG_LEN || (turned && dist >= MIN_TURN_SEG_LEN)) {
      ch.prevSlot = ch.liveSlot;
      ch.prevEpoch = ch.liveEpoch;
      ch.prevDirX = dirX;
      ch.prevDirZ = dirZ;
      ch.hasPrevDir = true;
      ch.anchorX = x;
      ch.anchorZ = z;
      ch.trailLX = currLX;
      ch.trailLY = currLY;
      ch.trailLZ = currLZ;
      ch.trailRX = currRX;
      ch.trailRY = currRY;
      ch.trailRZ = currRZ;
      ch.trailAlpha = currAlpha;
      ch.trailV = currV;
      ch.hasLiveQuad = false;
      ch.liveSlot = -1;
    }
  }

  /** Cleanly terminates a single wheel's active strip (e.g., lift-off or teleport). */
  endChannel(channel: number): void {
    const ch = this.channels[channel];
    if (!ch || !ch.active) return;
    if (ch.hasLiveQuad && ch.liveSlot >= 0 && this.slotEpochs[ch.liveSlot] === ch.liveEpoch) {
      this.writeQuadLeadingAlpha(ch.liveSlot, 0);
    }
    this.resetChannel(ch);
  }

  /** Cleanly terminates all active wheel strips without erasing existing marks on track. */
  endAll(): void {
    for (let i = 0; i < this.channels.length; i++) {
      this.endChannel(i);
    }
  }

  /** Flushes dirty attribute flags to the GPU once per frame after updates complete. */
  commitGpuUpdates(): void {
    if (!this.dirty) return;
    this.posAttr.needsUpdate = true;
    this.uvAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.dirty = false;
  }

  /** Erases all skidmarks from the track and resets all active wheel strips. */
  clear(): void {
    this.cursor = 0;
    this.activeCount = 0;
    this.writeEpoch = 1;
    this.slotEpochs.fill(0);
    this.segAlpha0.fill(0);
    this.segAlpha1.fill(0);
    this.geometry.setDrawRange(0, 0);
    for (const ch of this.channels) {
      this.resetChannel(ch);
    }
    this.dirty = false;
  }

  dispose(): void {
    this.geometry.dispose();
    this.texture.dispose();
    this.material.dispose();
  }

  private beginChannel(ch: WheelStripState, x: number, z: number): void {
    ch.active = true;
    ch.hasLiveQuad = false;
    ch.liveSlot = -1;
    ch.liveEpoch = 0;
    ch.prevSlot = -1;
    ch.prevEpoch = 0;
    ch.hasPrevDir = false;
    ch.anchorX = x;
    ch.anchorZ = z;
    ch.lastX = x;
    ch.lastZ = z;
    ch.trailAlpha = 0;
    ch.trailV = 0;
    ch.intensity = 0;
  }

  private resetChannel(ch: WheelStripState): void {
    ch.active = false;
    ch.hasLiveQuad = false;
    ch.liveSlot = -1;
    ch.liveEpoch = 0;
    ch.prevSlot = -1;
    ch.prevEpoch = 0;
    ch.hasPrevDir = false;
    ch.intensity = 0;
  }

  private allocSlot(): number {
    const slot = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxSegments;
    this.slotEpochs[slot] = this.writeEpoch++;
    if (this.activeCount < this.maxSegments) {
      this.activeCount++;
      this.geometry.setDrawRange(0, this.activeCount * 6);
    } else {
      // Softly dissolve the oldest tail segments right ahead of the ring-buffer cursor
      const fadeLen = Math.min(TAIL_FADE_SLOTS, this.maxSegments - 1);
      for (let k = 0; k < fadeLen; k++) {
        const s = (this.cursor + k) % this.maxSegments;
        const f0 = k / fadeLen;
        const f1 = (k + 1) / fadeLen;
        const c0 = s * 16;
        const a0 = this.segAlpha0[s]! * f0;
        const a1 = this.segAlpha1[s]! * f1;
        this.colors[c0 + 3] = a0;
        this.colors[c0 + 7] = a0;
        this.colors[c0 + 11] = a1;
        this.colors[c0 + 15] = a1;
      }
    }
    this.dirty = true;
    return slot;
  }

  private writeQuad(
    slot: number,
    tlx: number,
    tly: number,
    tlz: number,
    trx: number,
    try_: number,
    trz: number,
    tv: number,
    ta: number,
    clx: number,
    cly: number,
    clz: number,
    crx: number,
    cry: number,
    crz: number,
    cv: number,
    ca: number,
  ): void {
    const p0 = slot * 12;
    this.positions[p0] = tlx;
    this.positions[p0 + 1] = tly;
    this.positions[p0 + 2] = tlz;
    this.positions[p0 + 3] = trx;
    this.positions[p0 + 4] = try_;
    this.positions[p0 + 5] = trz;
    this.positions[p0 + 6] = clx;
    this.positions[p0 + 7] = cly;
    this.positions[p0 + 8] = clz;
    this.positions[p0 + 9] = crx;
    this.positions[p0 + 10] = cry;
    this.positions[p0 + 11] = crz;

    const u0 = slot * 8;
    this.uvs[u0] = 0;
    this.uvs[u0 + 1] = tv;
    this.uvs[u0 + 2] = 1;
    this.uvs[u0 + 3] = tv;
    this.uvs[u0 + 4] = 0;
    this.uvs[u0 + 5] = cv;
    this.uvs[u0 + 6] = 1;
    this.uvs[u0 + 7] = cv;

    const c0 = slot * 16;
    this.colors[c0 + 3] = ta;
    this.colors[c0 + 7] = ta;
    this.colors[c0 + 11] = ca;
    this.colors[c0 + 15] = ca;
    this.segAlpha0[slot] = ta;
    this.segAlpha1[slot] = ca;

    this.dirty = true;
  }

  private writeQuadLeadingPositions(
    slot: number,
    clx: number,
    cly: number,
    clz: number,
    crx: number,
    cry: number,
    crz: number,
  ): void {
    const p0 = slot * 12;
    this.positions[p0 + 6] = clx;
    this.positions[p0 + 7] = cly;
    this.positions[p0 + 8] = clz;
    this.positions[p0 + 9] = crx;
    this.positions[p0 + 10] = cry;
    this.positions[p0 + 11] = crz;
    this.dirty = true;
  }

  private writeQuadLeadingAlpha(slot: number, ca: number): void {
    const c0 = slot * 16;
    this.colors[c0 + 11] = ca;
    this.colors[c0 + 15] = ca;
    this.segAlpha1[slot] = ca;
    this.dirty = true;
  }
}
