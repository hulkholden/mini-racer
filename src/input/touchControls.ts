import type { CarInput } from '../types';

type PedalId = 'gas' | 'brake' | 'drift';

export interface TouchControlsElements {
  root: HTMLElement;
  steerPad: HTMLElement;
  steerLeft: HTMLElement;
  steerRight: HTMLElement;
  pedals: HTMLElement;
  gasBtn: HTMLElement;
  brakeBtn: HTMLElement;
  driftBtn: HTMLElement;
}

const AUTO_GAS_STORAGE_KEY = 'mini-racer-auto-gas';
const STEER_DEADZONE = 0.08;
const STEER_FULL_LOCK = 0.34;

/**
 * Multi-touch arcade controller for mobile / touchscreen devices:
 * - Left thumb: unified Left/Right steering pad with pointer capture & slide-to-switch
 * - Right thumb: Gas, Brake/Rev, and Drift pedal cluster with multi-touch & slide-to-drift
 * - Smart 2-thumb powersliding: holding Drift keeps throttle engaged unless Brake is held
 * - Optional Auto-Gas toggle for relaxed one-thumb steering + tap Brake/Drift
 */
export class TouchControls {
  private readonly els: TouchControlsElements;
  private readonly onAnyGesture?: () => void;

  private enabled = false;
  private autoGas = false;
  private steerPointerId: number | null = null;
  private readonly pedalPointers = new Map<number, PedalId>();

  private steerValue = 0;
  private throttleValue = 0;
  private brakeValue = 0;
  private driftActive = false;

  constructor(els: TouchControlsElements, options?: { onAnyGesture?: () => void }) {
    this.els = els;
    this.onAnyGesture = options?.onAnyGesture;
    this.autoGas = this.loadAutoGasPref();
    this.syncPedalState();

    this.els.steerPad.addEventListener('pointerdown', this.handleSteerDown);
    this.els.steerPad.addEventListener('pointermove', this.handleSteerMove);
    this.els.steerPad.addEventListener('pointerup', this.handleSteerUp);
    this.els.steerPad.addEventListener('pointercancel', this.handleSteerUp);
    this.els.steerPad.addEventListener('lostpointercapture', this.handleSteerUp);

    this.els.pedals.addEventListener('pointerdown', this.handlePedalDown);
    this.els.pedals.addEventListener('pointermove', this.handlePedalMove);
    this.els.pedals.addEventListener('pointerup', this.handlePedalUp);
    this.els.pedals.addEventListener('pointercancel', this.handlePedalUp);
    this.els.pedals.addEventListener('lostpointercapture', this.handlePedalUp);

    this.els.root.addEventListener('contextmenu', this.preventContextMenu);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  get isAutoGas(): boolean {
    return this.autoGas;
  }

  setAutoGas(enabled: boolean): void {
    this.autoGas = enabled;
    try {
      window.localStorage.setItem(AUTO_GAS_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // Ignore storage quota or private-browsing errors
    }
    this.syncPedalState();
  }

  toggleAutoGas(): boolean {
    this.setAutoGas(!this.autoGas);
    return this.autoGas;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.releaseAll();
    } else {
      this.syncPedalState();
    }
  }

  releaseAll(): void {
    this.steerPointerId = null;
    this.steerValue = 0;
    this.pedalPointers.clear();
    this.syncSteerVisuals();
    this.syncPedalState();
  }

  sample(): CarInput {
    if (!this.enabled) {
      return { throttle: 0, brake: 0, steer: 0, drift: false };
    }
    return {
      throttle: this.throttleValue,
      brake: this.brakeValue,
      steer: this.steerValue,
      drift: this.driftActive,
    };
  }

  private loadAutoGasPref(): boolean {
    try {
      return window.localStorage.getItem(AUTO_GAS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private preventContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private handleWindowBlur = (): void => {
    this.releaseAll();
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.releaseAll();
    }
  };

  // --- Left Steering Pad ---
  private handleSteerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.onAnyGesture?.();

    if (this.steerPointerId !== null) return;
    this.steerPointerId = e.pointerId;
    try {
      this.els.steerPad.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may fail on synthetic events
    }
    this.updateSteerFromX(e.clientX);
  };

  private handleSteerMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.steerPointerId) return;
    e.preventDefault();
    this.updateSteerFromX(e.clientX);
  };

  private handleSteerUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.steerPointerId) return;
    this.steerPointerId = null;
    this.steerValue = 0;
    this.syncSteerVisuals();
  };

  private updateSteerFromX(clientX: number): void {
    const rect = this.els.steerPad.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const nx = ((clientX - rect.left) / width) * 2 - 1; // -1 (left edge) .. +1 (right edge)
    const absNx = Math.abs(nx);
    if (absNx <= STEER_DEADZONE) {
      this.steerValue = 0;
    } else {
      const mag = Math.min(1, (absNx - STEER_DEADZONE) / (STEER_FULL_LOCK - STEER_DEADZONE));
      // CarInput convention: +1 = left, -1 = right
      this.steerValue = nx < 0 ? mag : -mag;
    }
    this.syncSteerVisuals();
  }

  private syncSteerVisuals(): void {
    this.els.steerLeft.classList.toggle('is-active', this.steerValue > 0.05);
    this.els.steerRight.classList.toggle('is-active', this.steerValue < -0.05);
  }

  // --- Right Pedal Cluster ---
  private hitTestPedal(clientX: number, clientY: number): PedalId | null {
    const candidates: Array<[PedalId, HTMLElement]> = [
      ['drift', this.els.driftBtn],
      ['gas', this.els.gasBtn],
      ['brake', this.els.brakeBtn],
    ];
    for (const [id, el] of candidates) {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return id;
      }
    }
    return null;
  }

  private pedalFromEventTarget(target: EventTarget | null): PedalId | null {
    if (!(target instanceof Element)) return null;
    const btn = target.closest('[data-pedal]');
    const val = btn?.getAttribute('data-pedal');
    if (val === 'gas' || val === 'brake' || val === 'drift') return val;
    return null;
  }

  private handlePedalDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const pedal = this.pedalFromEventTarget(e.target) ?? this.hitTestPedal(e.clientX, e.clientY);
    if (!pedal) return;

    e.preventDefault();
    this.onAnyGesture?.();
    this.pedalPointers.set(e.pointerId, pedal);
    try {
      this.els.pedals.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may fail on synthetic events
    }
    this.syncPedalState();
  };

  private handlePedalMove = (e: PointerEvent): void => {
    const current = this.pedalPointers.get(e.pointerId);
    if (!current) return;
    e.preventDefault();

    const over = this.hitTestPedal(e.clientX, e.clientY);
    // Allow seamless thumb slide between Gas <-> Drift <-> Brake, while keeping the
    // active pedal engaged if the thumb drifts slightly off-button into empty margin.
    if (over && over !== current) {
      this.pedalPointers.set(e.pointerId, over);
      this.syncPedalState();
    }
  };

  private handlePedalUp = (e: PointerEvent): void => {
    if (this.pedalPointers.delete(e.pointerId)) {
      this.syncPedalState();
    }
  };

  private syncPedalState(): void {
    let gasHeld = false;
    let brakeHeld = false;
    let driftHeld = false;
    for (const pedal of this.pedalPointers.values()) {
      if (pedal === 'gas') gasHeld = true;
      else if (pedal === 'brake') brakeHeld = true;
      else if (pedal === 'drift') driftHeld = true;
    }

    this.brakeValue = brakeHeld ? 1 : 0;
    this.driftActive = driftHeld;

    if (!this.enabled) {
      this.throttleValue = 0;
      this.brakeValue = 0;
      this.driftActive = false;
    } else if (brakeHeld) {
      this.throttleValue = gasHeld ? 1 : 0;
    } else if (gasHeld || driftHeld || this.autoGas) {
      // Holding Drift without Brake maintains throttle so 2-thumb powerslides hold speed
      this.throttleValue = 1;
    } else {
      this.throttleValue = 0;
    }

    this.els.gasBtn.classList.toggle(
      'is-active',
      this.enabled && (gasHeld || (this.autoGas && !brakeHeld)),
    );
    this.els.gasBtn.classList.toggle('is-auto', this.autoGas);
    this.els.brakeBtn.classList.toggle('is-active', this.enabled && brakeHeld);
    this.els.driftBtn.classList.toggle('is-active', this.enabled && driftHeld);
  }

  dispose(): void {
    this.releaseAll();
    this.els.steerPad.removeEventListener('pointerdown', this.handleSteerDown);
    this.els.steerPad.removeEventListener('pointermove', this.handleSteerMove);
    this.els.steerPad.removeEventListener('pointerup', this.handleSteerUp);
    this.els.steerPad.removeEventListener('pointercancel', this.handleSteerUp);
    this.els.steerPad.removeEventListener('lostpointercapture', this.handleSteerUp);

    this.els.pedals.removeEventListener('pointerdown', this.handlePedalDown);
    this.els.pedals.removeEventListener('pointermove', this.handlePedalMove);
    this.els.pedals.removeEventListener('pointerup', this.handlePedalUp);
    this.els.pedals.removeEventListener('pointercancel', this.handlePedalUp);
    this.els.pedals.removeEventListener('lostpointercapture', this.handlePedalUp);

    this.els.root.removeEventListener('contextmenu', this.preventContextMenu);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
  }
}
