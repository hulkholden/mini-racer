import * as THREE from 'three';
import {
  FIXED_TICK_RATE,
  FRAME_STRIDE,
  type GhostRecording,
  type SerializedGhostRecording,
  type VehiclePose,
} from '../types';
import { createCarRig, type CarAssetTemplate, type CarVisualRig } from '../car/carModel';

const LEGACY_STORAGE_KEY = 'mini-racer:ghosts:v1';
const STORAGE_KEY_PREFIX = 'mini-racer:ghosts:v1:';
const MAX_SAVED_GHOSTS = 16;

function storageKeyForLevel(levelId: string): string {
  return `${STORAGE_KEY_PREFIX}${levelId}`;
}

export function peekBestLapForLevel(levelId: string): number | null {
  try {
    const raw =
      localStorage.getItem(storageKeyForLevel(levelId)) ??
      (levelId === 'figure-8-test' ? localStorage.getItem(LEGACY_STORAGE_KEY) : null);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SerializedGhostRecording[];
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    let best = Infinity;
    for (const item of parsed) {
      if (typeof item.lapTimeSec === 'number' && item.lapTimeSec < best) {
        best = item.lapTimeSec;
      }
    }
    return Number.isFinite(best) ? best : null;
  } catch {
    return null;
  }
}

const GHOST_PALETTE = [
  0xffc847, // Gold (reserved / best lap highlight)
  0x4de3ff, // Cyan
  0xa8ff60, // Lime
  0xff70d9, // Magenta
  0xff9f43, // Tangerine
  0x9c88ff, // Lavender
  0x55efc4, // Mint
  0x74b9ff, // Sky
];

/**
 * Records fixed-tick vehicle poses into a growable Float32Array (zero per-frame object allocations).
 * Every recorded frame corresponds to an exact simulation tick (e.g. 60 Hz), making playback
 * 100% deterministic across variable framerates and frameskips.
 */
export class GhostRecorder {
  private buffer: Float32Array;
  private count = 0;

  constructor(initialCapacityTicks = FIXED_TICK_RATE * 40) {
    this.buffer = new Float32Array(initialCapacityTicks * FRAME_STRIDE);
  }

  reset(): void {
    this.count = 0;
  }

  get frameCount(): number {
    return this.count;
  }

  recordTick(pose: VehiclePose): void {
    const needed = (this.count + 1) * FRAME_STRIDE;
    if (needed > this.buffer.length) {
      const next = new Float32Array(this.buffer.length * 2);
      next.set(this.buffer);
      this.buffer = next;
    }
    const base = this.count * FRAME_STRIDE;
    this.buffer[base] = pose.px;
    this.buffer[base + 1] = pose.py;
    this.buffer[base + 2] = pose.pz;
    this.buffer[base + 3] = pose.qx;
    this.buffer[base + 4] = pose.qy;
    this.buffer[base + 5] = pose.qz;
    this.buffer[base + 6] = pose.qw;
    this.buffer[base + 7] = pose.steerAngle;
    this.buffer[base + 8] = pose.wheelSpin;
    this.buffer[base + 9] = pose.flags;
    this.count++;
  }

  finalize(lapNumber: number, lapTimeSec: number, colorIndex: number): GhostRecording {
    const slice = this.buffer.slice(0, this.count * FRAME_STRIDE);
    return {
      id: `ghost-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      lapNumber,
      lapTimeSec,
      tickRate: FIXED_TICK_RATE,
      frameCount: this.count,
      data: slice,
      colorHex: GHOST_PALETTE[colorIndex % GHOST_PALETTE.length],
      createdAt: Date.now(),
    };
  }
}

interface ActiveGhost {
  recording: GhostRecording;
  rig: CarVisualRig;
}

/**
 * Manages simultaneous playback of many ghost recordings on screen at once.
 * Samples each ghost strictly by simulation time (simTimeSec * recording.tickRate)
 * with exact lerp + slerp between adjacent ticks — completely immune to frameskips.
 */
export class MultiGhostPlayer {
  readonly group = new THREE.Group();
  private readonly active: ActiveGhost[] = [];
  private template: CarAssetTemplate;
  private levelId: string;
  private visible = true;

  // Scratch objects to keep render loop allocation-free even with dozens of ghosts
  private readonly q0 = new THREE.Quaternion();
  private readonly q1 = new THREE.Quaternion();
  private readonly qOut = new THREE.Quaternion();

  constructor(template: CarAssetTemplate, levelId = 'figure-8-test') {
    this.template = template;
    this.levelId = levelId;
  }

  setTemplate(template: CarAssetTemplate): void {
    this.template = template;
  }

  setLevelId(levelId: string): void {
    this.levelId = levelId;
  }

  clearSceneOnly(): void {
    for (const a of this.active) {
      this.group.remove(a.rig.root);
    }
    this.active.length = 0;
  }

  get count(): number {
    return this.active.length;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.group.visible = v;
  }

  getRecordings(): GhostRecording[] {
    return this.active.map((a) => a.recording);
  }

  getBestTime(): number | null {
    if (this.active.length === 0) return null;
    let best = Infinity;
    for (const a of this.active) {
      if (a.recording.lapTimeSec < best) best = a.recording.lapTimeSec;
    }
    return Number.isFinite(best) ? best : null;
  }

  addRecording(rec: GhostRecording, isBest = false): void {
    const rig = createCarRig(this.template, {
      ghost: true,
      ghostColorHex: isBest ? GHOST_PALETTE[0] : rec.colorHex,
      ghostOpacity: isBest ? 0.56 : 0.34,
    });
    this.group.add(rig.root);
    this.active.push({ recording: rec, rig });

    // Cap total simultaneous ghosts while always keeping the fastest laps
    if (this.active.length > MAX_SAVED_GHOSTS) {
      this.active.sort((a, b) => a.recording.lapTimeSec - b.recording.lapTimeSec);
      const removed = this.active.pop();
      if (removed) {
        this.group.remove(removed.rig.root);
      }
    }
  }

  clearAll(): void {
    this.clearSceneOnly();
    try {
      localStorage.removeItem(storageKeyForLevel(this.levelId));
      if (this.levelId === 'figure-8-test') {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures in private contexts
    }
  }

  /**
   * Updates all active ghost cars to exact deterministic poses at `lapSimTimeSec`.
   * Ghosts loop cleanly or hold at finish if the player's current lap takes longer.
   */
  update(lapSimTimeSec: number): void {
    if (!this.visible || this.active.length === 0) return;

    for (const entry of this.active) {
      const rec = entry.recording;
      if (rec.frameCount < 2) continue;

      const exactTick = Math.max(0, lapSimTimeSec * rec.tickRate);
      const maxIdx = rec.frameCount - 1;
      const idx0 = Math.min(maxIdx, Math.floor(exactTick));
      const idx1 = Math.min(maxIdx, idx0 + 1);
      const alpha = idx0 === idx1 ? 0 : exactTick - idx0;

      const d = rec.data;
      const b0 = idx0 * FRAME_STRIDE;
      const b1 = idx1 * FRAME_STRIDE;

      const px = d[b0] + (d[b1] - d[b0]) * alpha;
      const py = d[b0 + 1] + (d[b1 + 1] - d[b0 + 1]) * alpha;
      const pz = d[b0 + 2] + (d[b1 + 2] - d[b0 + 2]) * alpha;

      this.q0.set(d[b0 + 3], d[b0 + 4], d[b0 + 5], d[b0 + 6]);
      this.q1.set(d[b1 + 3], d[b1 + 4], d[b1 + 5], d[b1 + 6]);
      this.qOut.slerpQuaternions(this.q0, this.q1, alpha);

      const steer = d[b0 + 7] + (d[b1 + 7] - d[b0 + 7]) * alpha;
      const wheelSpin = d[b0 + 8] + (d[b1 + 8] - d[b0 + 8]) * alpha;

      entry.rig.root.position.set(px, py, pz);
      entry.rig.root.quaternion.copy(this.qOut);
      entry.rig.setWheelAnimation(steer, wheelSpin);
    }
  }

  saveToStorage(): void {
    try {
      // Persist up to the 6 fastest ghosts to stay comfortably inside localStorage quota
      const top = [...this.active]
        .sort((a, b) => a.recording.lapTimeSec - b.recording.lapTimeSec)
        .slice(0, 6);
      const payload: SerializedGhostRecording[] = top.map(({ recording: r }) => ({
        id: r.id,
        lapNumber: r.lapNumber,
        lapTimeSec: r.lapTimeSec,
        tickRate: r.tickRate,
        frameCount: r.frameCount,
        // Round floats to 4 decimals for compact JSON
        data: Array.from(r.data, (v) => Math.round(v * 10000) / 10000),
        colorHex: r.colorHex,
        createdAt: r.createdAt,
      }));
      localStorage.setItem(storageKeyForLevel(this.levelId), JSON.stringify(payload));
    } catch {
      // Ignore quota errors gracefully
    }
  }

  loadFromStorage(): number {
    this.clearSceneOnly();
    try {
      const raw =
        localStorage.getItem(storageKeyForLevel(this.levelId)) ??
        (this.levelId === 'figure-8-test' ? localStorage.getItem(LEGACY_STORAGE_KEY) : null);
      if (!raw) return 0;
      const parsed = JSON.parse(raw) as SerializedGhostRecording[];
      if (!Array.isArray(parsed)) return 0;
      parsed.sort((a, b) => a.lapTimeSec - b.lapTimeSec);
      parsed.forEach((item, idx) => {
        if (!Array.isArray(item.data) || item.frameCount < 2) return;
        const rec: GhostRecording = {
          id: item.id,
          lapNumber: item.lapNumber,
          lapTimeSec: item.lapTimeSec,
          tickRate: item.tickRate || FIXED_TICK_RATE,
          frameCount: item.frameCount,
          data: new Float32Array(item.data),
          colorHex: item.colorHex ?? GHOST_PALETTE[(idx + 1) % GHOST_PALETTE.length],
          createdAt: item.createdAt ?? Date.now(),
        };
        this.addRecording(rec, idx === 0);
      });
      return this.active.length;
    } catch {
      return 0;
    }
  }
}
