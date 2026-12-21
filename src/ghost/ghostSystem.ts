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
const DEFAULT_GHOST_CAR_ID = 'micro-gt';

export interface GhostCarAssetResolver {
  getCachedTemplate: (carId: string) => CarAssetTemplate | null;
  loadTemplate: (carId: string) => Promise<CarAssetTemplate>;
  getRideHeightOffset: (carId: string) => number;
}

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

const BEST_GHOST_COLOR = 0xffe033; // Bright yellow for the fastest lap ghost
const OTHER_GHOST_COLOR = 0x67d8ff; // Light blue for all other ghosts
const BEST_GHOST_OPACITY = 0.56;
const OTHER_GHOST_OPACITY = 0.36;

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

  finalize(
    lapNumber: number,
    lapTimeSec: number,
    _colorIndex: number,
    carId = DEFAULT_GHOST_CAR_ID,
  ): GhostRecording {
    const slice = this.buffer.slice(0, this.count * FRAME_STRIDE);
    return {
      id: `ghost-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      carId,
      lapNumber,
      lapTimeSec,
      tickRate: FIXED_TICK_RATE,
      frameCount: this.count,
      data: slice,
      colorHex: OTHER_GHOST_COLOR,
      createdAt: Date.now(),
    };
  }
}

interface ActiveGhost {
  recording: GhostRecording;
  rig: CarVisualRig;
  isBest: boolean;
}

/**
 * Manages simultaneous playback of many ghost recordings on screen at once.
 * Each ghost uses the 3D vehicle model it was recorded with, and samples strictly
 * by simulation time (simTimeSec * recording.tickRate) with exact lerp + slerp
 * between adjacent ticks — completely immune to frameskips.
 */
export class MultiGhostPlayer {
  readonly group = new THREE.Group();
  private readonly active: ActiveGhost[] = [];
  private fallbackTemplate: CarAssetTemplate;
  private readonly assetResolver: GhostCarAssetResolver;
  private levelId: string;
  private visible = true;
  private sceneGeneration = 0;

  // Scratch objects to keep render loop allocation-free even with dozens of ghosts
  private readonly q0 = new THREE.Quaternion();
  private readonly q1 = new THREE.Quaternion();
  private readonly qOut = new THREE.Quaternion();

  constructor(
    fallbackTemplate: CarAssetTemplate,
    assetResolver: GhostCarAssetResolver,
    levelId = 'figure-8-test',
  ) {
    this.fallbackTemplate = fallbackTemplate;
    this.assetResolver = assetResolver;
    this.levelId = levelId;
  }

  setFallbackTemplate(template: CarAssetTemplate): void {
    this.fallbackTemplate = template;
  }

  setLevelId(levelId: string): void {
    this.levelId = levelId;
  }

  clearSceneOnly(): void {
    this.sceneGeneration++;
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

  private buildGhostRig(
    template: CarAssetTemplate,
    rec: GhostRecording,
    isBest: boolean,
  ): CarVisualRig {
    return createCarRig(template, {
      ghost: true,
      ghostColorHex: isBest ? BEST_GHOST_COLOR : OTHER_GHOST_COLOR,
      ghostOpacity: isBest ? BEST_GHOST_OPACITY : OTHER_GHOST_OPACITY,
      rideHeightOffset: this.assetResolver.getRideHeightOffset(rec.carId),
    });
  }

  private refreshBestHighlight(): void {
    if (this.active.length === 0) return;
    let fastest: ActiveGhost = this.active[0]!;
    for (let i = 1; i < this.active.length; i++) {
      const candidate = this.active[i]!;
      if (candidate.recording.lapTimeSec < fastest.recording.lapTimeSec) {
        fastest = candidate;
      }
    }
    for (const entry of this.active) {
      const shouldBeBest = entry === fastest;
      if (entry.isBest !== shouldBeBest) {
        entry.isBest = shouldBeBest;
        entry.rig.setGhostAppearance(
          shouldBeBest ? BEST_GHOST_COLOR : OTHER_GHOST_COLOR,
          shouldBeBest ? BEST_GHOST_OPACITY : OTHER_GHOST_OPACITY,
        );
      }
    }
  }

  addRecording(rec: GhostRecording, isBest = false): void {
    const cachedTemplate = this.assetResolver.getCachedTemplate(rec.carId);
    const initialTemplate = cachedTemplate ?? this.fallbackTemplate;
    const rig = this.buildGhostRig(initialTemplate, rec, isBest);
    this.group.add(rig.root);

    const entry: ActiveGhost = { recording: rec, rig, isBest };
    this.active.push(entry);

    // If this ghost's car GLB is still loading in the background, swap its rig once ready
    if (!cachedTemplate) {
      const gen = this.sceneGeneration;
      void this.assetResolver
        .loadTemplate(rec.carId)
        .then((loadedTemplate) => {
          if (gen !== this.sceneGeneration) return;
          if (!this.active.includes(entry)) return;
          const prevRoot = entry.rig.root;
          const nextRig = this.buildGhostRig(loadedTemplate, rec, entry.isBest);
          nextRig.root.position.copy(prevRoot.position);
          nextRig.root.quaternion.copy(prevRoot.quaternion);
          this.group.remove(prevRoot);
          this.group.add(nextRig.root);
          entry.rig = nextRig;
        })
        .catch(() => {
          // Keep fallback rig if the asset fails to load
        });
    }

    // Cap total simultaneous ghosts while always keeping the fastest laps
    if (this.active.length > MAX_SAVED_GHOSTS) {
      this.active.sort((a, b) => a.recording.lapTimeSec - b.recording.lapTimeSec);
      const removed = this.active.pop();
      if (removed) {
        this.group.remove(removed.rig.root);
      }
    }

    // Ensure strictly the single fastest ghost is yellow and all others are light blue
    this.refreshBestHighlight();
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
        carId: r.carId,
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
          carId:
            typeof item.carId === 'string' && item.carId.length > 0
              ? item.carId
              : DEFAULT_GHOST_CAR_ID,
          lapNumber: item.lapNumber,
          lapTimeSec: item.lapTimeSec,
          tickRate: item.tickRate || FIXED_TICK_RATE,
          frameCount: item.frameCount,
          data: new Float32Array(item.data),
          colorHex: idx === 0 ? BEST_GHOST_COLOR : OTHER_GHOST_COLOR,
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
