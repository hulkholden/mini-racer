import type { CarInput } from '../types';

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly onResetCb?: () => void;
  private readonly onToggleGhostsCb?: () => void;
  private readonly onToggleTuneCb?: () => void;
  private readonly onHornCb?: () => void;
  private readonly onToggleMuteCb?: () => void;
  private readonly onStartCountdownCb?: () => void;
  private readonly onToggleDebugCb?: () => void;
  private readonly onMenuCb?: () => void;
  private readonly onAnyGestureCb?: () => void;
  private gamepadHornWasPressed = false;
  private gameplayEnabled = false;

  constructor(callbacks?: {
    onReset?: () => void;
    onToggleGhosts?: () => void;
    onToggleTune?: () => void;
    onHorn?: () => void;
    onToggleMute?: () => void;
    onStartCountdown?: () => void;
    onToggleDebug?: () => void;
    onMenu?: () => void;
    onAnyGesture?: () => void;
  }) {
    this.onResetCb = callbacks?.onReset;
    this.onToggleGhostsCb = callbacks?.onToggleGhosts;
    this.onToggleTuneCb = callbacks?.onToggleTune;
    this.onHornCb = callbacks?.onHorn;
    this.onToggleMuteCb = callbacks?.onToggleMute;
    this.onStartCountdownCb = callbacks?.onStartCountdown;
    this.onToggleDebugCb = callbacks?.onToggleDebug;
    this.onMenuCb = callbacks?.onMenu;
    this.onAnyGestureCb = callbacks?.onAnyGesture;

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('blur', this.handleBlur);
  }

  setGameplayEnabled(enabled: boolean): void {
    this.gameplayEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
    }
  }

  private handlePointerDown = (): void => {
    this.onAnyGestureCb?.();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.onAnyGestureCb?.();
    const code = e.code;

    if (!e.repeat && code === 'KeyM') {
      this.onToggleMuteCb?.();
    }

    if (!this.gameplayEnabled) return;

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === 'KeyR') this.onResetCb?.();
      if (code === 'KeyG') this.onToggleGhostsCb?.();
      if (code === 'KeyT') this.onToggleTuneCb?.();
      if (code === 'KeyH') this.onHornCb?.();
      if (code === 'KeyP') this.onToggleDebugCb?.();
      if (code === 'Enter') this.onStartCountdownCb?.();
      if (code === 'Escape') this.onMenuCb?.();
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
  };

  sample(): CarInput {
    if (!this.gameplayEnabled) {
      return { throttle: 0, brake: 0, steer: 0, drift: false };
    }
    let throttle = this.keys.has('ArrowUp') || this.keys.has('KeyW') ? 1 : 0;
    let brake = this.keys.has('ArrowDown') || this.keys.has('KeyS') ? 1 : 0;
    let steer = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) steer += 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) steer -= 1;
    let drift =
      this.keys.has('Space') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    // Optional gamepad support (left stick steers, RT/A gas, LT/B brake, X/RB drift)
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const axisX = pad.axes[0] ?? 0;
      if (Math.abs(axisX) > 0.12) {
        steer = Math.max(-1, Math.min(1, steer - axisX));
      }
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.05 || pad.buttons[0]?.pressed) throttle = Math.max(throttle, rt || 1);
      if (lt > 0.05 || pad.buttons[1]?.pressed) brake = Math.max(brake, lt || 1);
      if (pad.buttons[2]?.pressed || pad.buttons[5]?.pressed) drift = true;
      const hornPressed = Boolean(pad.buttons[3]?.pressed);
      if (hornPressed && !this.gamepadHornWasPressed) {
        this.onAnyGestureCb?.();
        this.onHornCb?.();
      }
      this.gamepadHornWasPressed = hornPressed;
      break;
    }

    return { throttle, brake, steer, drift };
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('blur', this.handleBlur);
  }
}
