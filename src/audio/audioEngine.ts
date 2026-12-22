import { unpackSfxBundle } from './sfxBundle';
import {
  getSfxVariantFilenames,
  pickNextVariantIndex,
  SFX_ASSET_IDS,
  SFX_CATALOG,
  type SfxId,
} from './sfxCatalog';

const MUTED_STORAGE_KEY = 'mini-racer:audio:muted';
const MASTER_VOLUME = 0.78;

const MIN_INTERVAL_MS: Partial<Record<SfxId, number>> = {
  'wall-bump': 130,
  'jump-land': 260,
  brake: 320,
  horn: 140,
  'countdown-pip': 120,
  'countdown-go': 200,
  'ui-tick': 35,
  'ui-confirm': 70,
  'ui-back': 70,
};

const MAX_PENDING_ONESHOT_AGE_MS = 400;

export interface CarAudioFrame {
  speedRatio: number; // 0..1+
  throttle: number; // 0..1
  grounded: boolean;
  drifting: boolean;
  lateralSpeed: number;
}

/**
 * Web Audio SFX engine for Mini Racer.
 * Preloads the single ID3-stripped `sfx-bundle.bin` pack, unlocks cleanly on first user
 * interaction, runs continuous engine + drift loops, and plays non-repeating one-shot variants.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rawFiles: Map<string, ArrayBuffer> | null = null;
  private preloadPromise: Promise<void> | null = null;
  private readonly buffers = new Map<SfxId, AudioBuffer[]>();
  private readonly decodingIds = new Map<SfxId, Promise<AudioBuffer[] | null>>();
  private readonly lastVariant = new Map<SfxId, number>();
  private readonly lastPlayMs = new Map<SfxId, number>();

  private decodeStarted = false;
  private loopsStarted = false;
  private drivingLoopsActive = false;
  private muted: boolean;

  // Continuous engine + drift nodes
  private engineFilter: BiquadFilterNode | null = null;
  private idleSrc: AudioBufferSourceNode | null = null;
  private revSrc: AudioBufferSourceNode | null = null;
  private idleGain: GainNode | null = null;
  private revGain: GainNode | null = null;
  private skidSrc: AudioBufferSourceNode | null = null;
  private skidGain: GainNode | null = null;
  private smoothRpm = 0;

  constructor() {
    this.muted = this.readStoredMuted();
  }

  private readStoredMuted(): boolean {
    try {
      return localStorage.getItem(MUTED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  setMuted(m: boolean): void {
    this.muted = m;
    try {
      localStorage.setItem(MUTED_STORAGE_KEY, m ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : MASTER_VOLUME, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Fetches the packed binary SFX bundle immediately so RAM is warm before user gesture. */
  preload(bundleUrl = './assets/sfx-bundle.bin'): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    this.preloadPromise = (async () => {
      try {
        const res = await fetch(bundleUrl);
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        this.rawFiles = unpackSfxBundle(buf);
        if (this.ctx && !this.decodeStarted) {
          void this.decodeAll();
        }
      } catch (err) {
        console.warn('SFX preload skipped:', err);
      }
    })();
    return this.preloadPromise;
  }

  /** Unlocks/creates the Web Audio context on first user input (keyboard, pointer, or button). */
  unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : MASTER_VOLUME;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (this.rawFiles && !this.decodeStarted) {
      void this.decodeAll();
    }
  }

  private decodeId(id: SfxId): Promise<AudioBuffer[] | null> {
    const existing = this.buffers.get(id);
    if (existing && existing.length > 0) return Promise.resolve(existing);

    const inflight = this.decodingIds.get(id);
    if (inflight) return inflight;

    if (!this.ctx || !this.rawFiles) return Promise.resolve(null);

    const task = (async () => {
      const fileNames = getSfxVariantFilenames(id);
      const decoded: AudioBuffer[] = [];
      for (const file of fileNames) {
        const raw = this.rawFiles?.get(file);
        if (!raw || !this.ctx) continue;
        try {
          const buf = await this.ctx.decodeAudioData(raw.slice(0));
          decoded.push(buf);
        } catch (err) {
          console.warn(`Failed decoding ${file}:`, err);
        }
      }
      if (decoded.length > 0) {
        this.buffers.set(id, decoded);
        return decoded;
      }
      return null;
    })();

    this.decodingIds.set(id, task);
    void task.finally(() => this.decodingIds.delete(id));
    return task;
  }

  private async decodeAll(): Promise<void> {
    if (!this.ctx || !this.rawFiles || this.decodeStarted) return;
    this.decodeStarted = true;

    await Promise.all(SFX_ASSET_IDS.map((id) => this.decodeId(id)));

    this.startContinuousLoops();
  }

  private startContinuousLoops(): void {
    if (this.loopsStarted || !this.ctx || !this.masterGain) return;
    const idleBuf = this.buffers.get('engine-idle')?.[0];
    const revBuf = this.buffers.get('engine-rev')?.[0];
    const skidBuf = this.buffers.get('skid-loop')?.[0];
    if (!idleBuf || !revBuf) return;

    this.loopsStarted = true;
    const now = this.ctx.currentTime;

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.setValueAtTime(2400, now);
    this.engineFilter.Q.setValueAtTime(0.7, now);
    this.engineFilter.connect(this.masterGain);

    this.idleGain = this.ctx.createGain();
    this.idleGain.gain.setValueAtTime(0.0001, now);
    this.idleGain.connect(this.engineFilter);

    this.revGain = this.ctx.createGain();
    this.revGain.gain.setValueAtTime(0.0001, now);
    this.revGain.connect(this.engineFilter);

    this.idleSrc = this.ctx.createBufferSource();
    this.idleSrc.buffer = idleBuf;
    this.idleSrc.loop = true;
    this.idleSrc.connect(this.idleGain);
    this.idleSrc.start(now);

    this.revSrc = this.ctx.createBufferSource();
    this.revSrc.buffer = revBuf;
    this.revSrc.loop = true;
    this.revSrc.connect(this.revGain);
    this.revSrc.start(now);

    if (skidBuf) {
      this.skidGain = this.ctx.createGain();
      this.skidGain.gain.setValueAtTime(0.0001, now);
      this.skidGain.connect(this.masterGain);

      this.skidSrc = this.ctx.createBufferSource();
      this.skidSrc.buffer = skidBuf;
      this.skidSrc.loop = true;
      this.skidSrc.connect(this.skidGain);
      this.skidSrc.start(now);
    }
  }

  setDrivingLoopsActive(active: boolean): void {
    this.drivingLoopsActive = active;
    if (!active && this.ctx && this.idleGain && this.revGain) {
      const now = this.ctx.currentTime;
      this.idleGain.gain.setTargetAtTime(0.0001, now, 0.05);
      this.revGain.gain.setTargetAtTime(0.0001, now, 0.05);
      if (this.skidGain) {
        this.skidGain.gain.setTargetAtTime(0.0001, now, 0.04);
      }
      this.smoothRpm = 0;
    }
  }

  /** Updates continuous engine RPM crossfade and drift tire squeal every render frame. */
  updateCarLoops(dt: number, state: CarAudioFrame): void {
    if (
      !this.drivingLoopsActive ||
      !this.loopsStarted ||
      !this.ctx ||
      !this.idleGain ||
      !this.revGain ||
      !this.idleSrc ||
      !this.revSrc ||
      !this.engineFilter
    ) {
      return;
    }

    const clampedSpeed = Math.max(0, Math.min(1.15, state.speedRatio));
    const targetRpm = Math.min(
      1,
      clampedSpeed * 0.82 + state.throttle * 0.24 + (!state.grounded && state.throttle > 0.1 ? 0.14 : 0),
    );
    const alpha = 1 - Math.exp(-8.5 * Math.min(0.05, dt));
    this.smoothRpm += (targetRpm - this.smoothRpm) * alpha;

    const now = this.ctx.currentTime;
    const t = this.smoothRpm;
    const airPitchBoost = !state.grounded ? 0.08 : 0;

    const idleLevel = Math.max(0.0001, (1 - t * 0.96) * SFX_CATALOG['engine-idle'].defaultGain);
    const revLevel = Math.max(
      0.0001,
      Math.pow(Math.max(0, t), 0.78) * SFX_CATALOG['engine-rev'].defaultGain,
    );

    this.idleGain.gain.setTargetAtTime(idleLevel, now, 0.04);
    this.revGain.gain.setTargetAtTime(revLevel, now, 0.04);
    this.idleSrc.playbackRate.setTargetAtTime(0.92 + t * 0.52 + airPitchBoost, now, 0.04);
    this.revSrc.playbackRate.setTargetAtTime(0.68 + t * 0.92 + airPitchBoost, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(2400 + t * 13600, now, 0.05);

    if (this.skidGain && this.skidSrc) {
      const slipStrength = state.drifting && state.grounded
        ? Math.min(1, Math.max(0.35, Math.abs(state.lateralSpeed) / 9.5))
        : 0;
      const targetSkidGain = slipStrength * SFX_CATALOG['skid-loop'].defaultGain;
      this.skidGain.gain.setTargetAtTime(targetSkidGain, now, slipStrength > 0 ? 0.035 : 0.05);
      if (slipStrength > 0) {
        this.skidSrc.playbackRate.setTargetAtTime(0.9 + clampedSpeed * 0.28, now, 0.05);
      }
    }
  }

  private triggerBuffer(
    id: SfxId,
    list: AudioBuffer[],
    options?: { gainScale?: number; pitchScale?: number },
  ): void {
    if (!this.ctx || !this.masterGain || this.muted || list.length === 0) return;

    const idx = pickNextVariantIndex(list.length, this.lastVariant.get(id));
    this.lastVariant.set(id, idx);

    const entry = SFX_CATALOG[id];
    const buf = list[idx]!;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const jitter = entry.pitchJitter > 0 ? (Math.random() * 2 - 1) * entry.pitchJitter : 0;
    src.playbackRate.value = (options?.pitchScale ?? 1) + jitter;

    const gain = this.ctx.createGain();
    gain.gain.value = entry.defaultGain * (options?.gainScale ?? 1);

    src.connect(gain);
    gain.connect(this.masterGain);

    const offset = entry.trimStartSec
      ? Math.min(entry.trimStartSec, Math.max(0, buf.duration - 0.01))
      : 0;
    src.start(0, offset);
  }

  private async playOneShotWhenReady(
    id: SfxId,
    options: { gainScale?: number; pitchScale?: number } | undefined,
    queuedAtMs: number,
  ): Promise<void> {
    if (this.preloadPromise && !this.rawFiles) {
      await this.preloadPromise;
    }
    if (!this.ctx || this.muted) return;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return;
      }
    }
    const list = await this.decodeId(id);
    if (!list || this.muted) return;
    if (performance.now() - queuedAtMs > MAX_PENDING_ONESHOT_AGE_MS) return;
    this.triggerBuffer(id, list, options);
  }

  /** Plays a one-shot SFX with non-repeating variant selection, cooldown, and optional gain/pitch scaling. */
  playOneShot(id: SfxId, options?: { gainScale?: number; pitchScale?: number }): void {
    if (!this.ctx || !this.masterGain || this.muted) return;

    const nowMs = performance.now();
    const minGap = MIN_INTERVAL_MS[id] ?? 60;
    const prevMs = this.lastPlayMs.get(id) ?? -Infinity;
    if (nowMs - prevMs < minGap) return;
    this.lastPlayMs.set(id, nowMs);

    const list = this.buffers.get(id);
    if (list && list.length > 0 && this.ctx.state === 'running') {
      this.triggerBuffer(id, list, options);
      return;
    }

    void this.playOneShotWhenReady(id, options, nowMs);
  }

  playWallBump(impactSpeed: number): void {
    if (impactSpeed < 2.2) return;
    const intensity = Math.min(1, (impactSpeed - 2.2) / 14);
    this.playOneShot('wall-bump', {
      gainScale: 0.4 + intensity * 0.65,
      pitchScale: 0.94 + intensity * 0.14,
    });
  }

  playJumpLand(landingIntensity: number): void {
    if (landingIntensity <= 0) return;
    const norm = Math.min(1, Math.max(0, (landingIntensity - 2.5) / 8));
    this.playOneShot('jump-land', {
      gainScale: 0.55 + norm * 0.5,
      pitchScale: 0.95 + norm * 0.1,
    });
  }

  playBrake(): void {
    this.playOneShot('brake');
  }

  playHorn(): void {
    this.playOneShot('horn');
  }

  playCountdownPip(isGo: boolean): void {
    this.playOneShot(isGo ? 'countdown-go' : 'countdown-pip');
  }

  /** Plays a subtle tactile mechanical "snick" for cycling cars/levels or moving menu selection. */
  playUiTick(direction = 0, options?: { gainScale?: number }): void {
    const pitchScale = direction > 0 ? 1.03 : direction < 0 ? 0.97 : 1;
    this.playOneShot('ui-tick', {
      gainScale: options?.gainScale ?? 1,
      pitchScale,
    });
  }

  /** Plays a snappy confirmation chime for selecting menu actions (Race, Select Car, Select Level). */
  playUiConfirm(emphasis: 'default' | 'primary' = 'default'): void {
    if (emphasis === 'primary') {
      this.playOneShot('ui-confirm', { gainScale: 1.08, pitchScale: 1.05 });
    } else {
      this.playOneShot('ui-confirm');
    }
  }

  /** Plays a soft muted tap when navigating back to the menu. */
  playUiBack(): void {
    this.playOneShot('ui-back');
  }

  dispose(): void {
    try {
      this.idleSrc?.stop();
      this.revSrc?.stop();
      this.skidSrc?.stop();
      void this.ctx?.close();
    } catch {
      // ignore
    }
  }
}
