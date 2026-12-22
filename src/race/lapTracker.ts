import * as THREE from 'three';
import { FIXED_DT } from '../types';
import type { CheckpointGate } from '../track/trackTypes';

export interface LapCompleteEvent {
  lapNumber: number;
  lapTimeSec: number;
  isNewBest: boolean;
}

export interface LapUpdateEvent {
  completed: LapCompleteEvent | null;
  /** 1-based checkpoint number that was newly missed (or re-flagged at the finish line), else null. */
  missedCheckpointNumber: number | null;
  /** True on the tick a previously missed checkpoint is finally cleared. */
  missedCleared: boolean;
}

const BYPASS_OUTER_MARGIN = 22.0; // Lateral distance beyond halfWidth that counts as bypassing a gate wide
const MIN_FORWARD_ALIGN = 0.45; // Travel direction dot gate.forward threshold (~63 deg) to avoid 90 deg false hits

/**
 * Validates full circuit laps using ordered checkpoint plane crossings and detects
 * missed/bypassed checkpoints immediately so the HUD and 3D guide can direct the player back.
 * Driven strictly by integer simulation ticks so lap times and ghost playback stay 100% synced.
 */
export class LapTracker {
  private readonly startGate: CheckpointGate;
  private readonly checkpoints: CheckpointGate[];
  private readonly prevPos = new THREE.Vector3();
  private hasPrev = false;

  lapNumber = 1;
  lapStarted = false;
  lapStartTick = 0;
  bestLapSec: number | null = null;
  lastLapSec: number | null = null;
  missedCheckpoint = false;
  private nextCheckpoint = 0;

  constructor(startGate: CheckpointGate, checkpoints: CheckpointGate[]) {
    this.startGate = startGate;
    this.checkpoints = checkpoints;
  }

  get nextCheckpointIndex(): number {
    return this.nextCheckpoint;
  }

  get totalCheckpoints(): number {
    return this.checkpoints.length;
  }

  get activeCheckpointGate(): CheckpointGate | null {
    if (!this.lapStarted || this.nextCheckpoint >= this.checkpoints.length) return null;
    return this.checkpoints[this.nextCheckpoint] ?? null;
  }

  setBestTime(bestSec: number | null): void {
    this.bestLapSec = bestSec;
  }

  reset(currentTick: number, pos: THREE.Vector3): void {
    this.lapStarted = false;
    this.lapStartTick = currentTick;
    this.nextCheckpoint = 0;
    this.missedCheckpoint = false;
    this.prevPos.copy(pos);
    this.hasPrev = true;
  }

  /** Updates the previous position without resetting lap progress (e.g., on fall-off respawn). */
  syncPosition(pos: THREE.Vector3): void {
    this.prevPos.copy(pos);
    this.hasPrev = true;
  }

  getLapElapsedSec(currentTick: number, alpha = 0): number {
    if (!this.lapStarted) return 0;
    return Math.max(0, (currentTick - this.lapStartTick + alpha) * FIXED_DT);
  }

  update(currentTick: number, pos: THREE.Vector3): LapUpdateEvent {
    const result: LapUpdateEvent = {
      completed: null,
      missedCheckpointNumber: null,
      missedCleared: false,
    };

    if (!this.hasPrev) {
      this.prevPos.copy(pos);
      this.hasPrev = true;
      return result;
    }

    // 1. Check start/finish gate crossing in the forward direction
    if (this.didCrossGateForward(this.startGate, this.prevPos, pos)) {
      if (!this.lapStarted) {
        this.lapStarted = true;
        this.lapStartTick = currentTick;
        this.nextCheckpoint = 0;
        this.missedCheckpoint = false;
      } else if (this.nextCheckpoint >= this.checkpoints.length) {
        const lapTimeSec = (currentTick - this.lapStartTick) * FIXED_DT;
        if (lapTimeSec > 4.0) {
          const isNewBest = this.bestLapSec === null || lapTimeSec < this.bestLapSec;
          if (isNewBest) this.bestLapSec = lapTimeSec;
          this.lastLapSec = lapTimeSec;
          result.completed = {
            lapNumber: this.lapNumber,
            lapTimeSec,
            isNewBest,
          };
          this.lapNumber++;
          this.lapStartTick = currentTick;
          this.nextCheckpoint = 0;
          this.missedCheckpoint = false;
        }
      } else if ((currentTick - this.lapStartTick) * FIXED_DT > 2.5) {
        // Crossed Finish Line without hitting all required checkpoints
        this.missedCheckpoint = true;
        result.missedCheckpointNumber = this.nextCheckpoint + 1;
      }
    }

    // 2. Advance ordered checkpoints or detect missed/skipped gates
    if (this.lapStarted && this.nextCheckpoint < this.checkpoints.length) {
      const gate = this.checkpoints[this.nextCheckpoint]!;
      if (this.didCrossGateForward(gate, this.prevPos, pos)) {
        this.nextCheckpoint++;
        if (this.missedCheckpoint) {
          this.missedCheckpoint = false;
          result.missedCleared = true;
        }
      } else if (!this.missedCheckpoint) {
        // Case A: Bypassed the active checkpoint's plane wide off-track while moving forward
        const bypassedWide = this.didBypassGateWide(gate, this.prevPos, pos);
        // Case B: Crossed any subsequent checkpoint out of order
        let crossedLater = false;
        if (!bypassedWide) {
          for (let k = this.nextCheckpoint + 1; k < this.checkpoints.length; k++) {
            const later = this.checkpoints[k]!;
            if (this.didCrossGateForward(later, this.prevPos, pos, MIN_FORWARD_ALIGN)) {
              crossedLater = true;
              break;
            }
          }
        }
        if (bypassedWide || crossedLater) {
          this.missedCheckpoint = true;
          result.missedCheckpointNumber = this.nextCheckpoint + 1;
        }
      }
    }

    this.prevPos.copy(pos);
    return result;
  }

  private didCrossGateForward(
    gate: CheckpointGate,
    prev: THREE.Vector3,
    curr: THREE.Vector3,
    minAlign = 0,
  ): boolean {
    const prevDx = prev.x - gate.center.x;
    const prevDz = prev.z - gate.center.z;
    const currDx = curr.x - gate.center.x;
    const currDz = curr.z - gate.center.z;

    const prevDot = prevDx * gate.forward.x + prevDz * gate.forward.z;
    const currDot = currDx * gate.forward.x + currDz * gate.forward.z;

    if (prevDot < 0 && currDot >= 0) {
      if (minAlign > 0) {
        const mx = curr.x - prev.x;
        const mz = curr.z - prev.z;
        const mLen = Math.hypot(mx, mz);
        if (mLen < 1e-4) return false;
        const align = (mx * gate.forward.x + mz * gate.forward.z) / mLen;
        if (align < minAlign) return false;
      }
      const t = prevDot / (prevDot - currDot || 1);
      const hitX = prevDx + (currDx - prevDx) * t;
      const hitZ = prevDz + (currDz - prevDz) * t;
      const lateral = Math.abs(hitX * gate.right.x + hitZ * gate.right.z);
      return lateral <= gate.halfWidth;
    }
    return false;
  }

  private didBypassGateWide(
    gate: CheckpointGate,
    prev: THREE.Vector3,
    curr: THREE.Vector3,
  ): boolean {
    const prevDx = prev.x - gate.center.x;
    const prevDz = prev.z - gate.center.z;
    const currDx = curr.x - gate.center.x;
    const currDz = curr.z - gate.center.z;

    const prevDot = prevDx * gate.forward.x + prevDz * gate.forward.z;
    const currDot = currDx * gate.forward.x + currDz * gate.forward.z;

    if (prevDot < 0 && currDot >= 0) {
      const mx = curr.x - prev.x;
      const mz = curr.z - prev.z;
      const mLen = Math.hypot(mx, mz);
      if (mLen < 1e-4) return false;
      const align = (mx * gate.forward.x + mz * gate.forward.z) / mLen;
      if (align < MIN_FORWARD_ALIGN) return false;

      const t = prevDot / (prevDot - currDot || 1);
      const hitX = prevDx + (currDx - prevDx) * t;
      const hitZ = prevDz + (currDz - prevDz) * t;
      const lateral = Math.abs(hitX * gate.right.x + hitZ * gate.right.z);
      return lateral > gate.halfWidth && lateral <= gate.halfWidth + BYPASS_OUTER_MARGIN;
    }
    return false;
  }
}

export function formatLapTime(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--:--.--';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const whole = Math.floor(rem);
  const hundredths = Math.floor((rem - whole) * 100);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}
