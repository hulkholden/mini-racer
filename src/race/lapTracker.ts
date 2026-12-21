import * as THREE from 'three';
import { FIXED_DT } from '../types';
import type { CheckpointGate } from '../track/figureEightTrack';

export interface LapCompleteEvent {
  lapNumber: number;
  lapTimeSec: number;
  isNewBest: boolean;
}

/**
 * Validates full figure-8 laps using ordered checkpoint plane crossings.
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
  private nextCheckpoint = 0;

  constructor(startGate: CheckpointGate, checkpoints: CheckpointGate[]) {
    this.startGate = startGate;
    this.checkpoints = checkpoints;
  }

  setBestTime(bestSec: number | null): void {
    this.bestLapSec = bestSec;
  }

  reset(currentTick: number, pos: THREE.Vector3): void {
    this.lapStarted = false;
    this.lapStartTick = currentTick;
    this.nextCheckpoint = 0;
    this.prevPos.copy(pos);
    this.hasPrev = true;
  }

  getLapElapsedSec(currentTick: number, alpha = 0): number {
    if (!this.lapStarted) return 0;
    return Math.max(0, (currentTick - this.lapStartTick + alpha) * FIXED_DT);
  }

  update(currentTick: number, pos: THREE.Vector3): LapCompleteEvent | null {
    if (!this.hasPrev) {
      this.prevPos.copy(pos);
      this.hasPrev = true;
      return null;
    }

    let completed: LapCompleteEvent | null = null;

    // 1. Check start/finish gate crossing in the forward direction
    if (this.didCrossGateForward(this.startGate, this.prevPos, pos)) {
      if (!this.lapStarted) {
        this.lapStarted = true;
        this.lapStartTick = currentTick;
        this.nextCheckpoint = 0;
      } else if (this.nextCheckpoint >= this.checkpoints.length) {
        const lapTimeSec = (currentTick - this.lapStartTick) * FIXED_DT;
        if (lapTimeSec > 4.0) {
          const isNewBest = this.bestLapSec === null || lapTimeSec < this.bestLapSec;
          if (isNewBest) this.bestLapSec = lapTimeSec;
          this.lastLapSec = lapTimeSec;
          completed = {
            lapNumber: this.lapNumber,
            lapTimeSec,
            isNewBest,
          };
          this.lapNumber++;
          this.lapStartTick = currentTick;
          this.nextCheckpoint = 0;
        }
      }
    }

    // 2. Advance ordered figure-8 checkpoints
    if (this.lapStarted && this.nextCheckpoint < this.checkpoints.length) {
      const gate = this.checkpoints[this.nextCheckpoint];
      if (this.didCrossGateForward(gate, this.prevPos, pos)) {
        this.nextCheckpoint++;
      }
    }

    this.prevPos.copy(pos);
    return completed;
  }

  private didCrossGateForward(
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
      const t = prevDot / (prevDot - currDot || 1);
      const hitX = prevDx + (currDx - prevDx) * t;
      const hitZ = prevDz + (currDz - prevDz) * t;
      const lateral = Math.abs(hitX * gate.right.x + hitZ * gate.right.z);
      return lateral <= gate.halfWidth;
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
