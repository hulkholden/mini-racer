import * as THREE from 'three';
import {
  DEFAULT_CAMERA_PARAMS,
  DEFAULT_PHYSICS_PARAMS,
  FIXED_DT,
  type CameraParams,
  type PhysicsParams,
} from './types';
import { buildFigureEightTrack } from './track/figureEightTrack';
import { createCarRig, loadCarAsset, SkidMarkSystem } from './car/carModel';
import { ArcadeCarPhysics } from './physics/arcadeCarPhysics';
import { DynamicOverheadCamera } from './camera/dynamicCamera';
import { GhostRecorder, MultiGhostPlayer } from './ghost/ghostSystem';
import { InputManager } from './input/inputManager';
import { formatLapTime, LapTracker } from './race/lapTracker';
import { mountTunePanel } from './ui/tunePanel';
import { AudioEngine } from './audio/audioEngine';
import { PhysicsDebugOverlay } from './debug/physicsDebugOverlay';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudLap = document.getElementById('hud-lap')!;
  const hudTime = document.getElementById('hud-time')!;
  const hudBest = document.getElementById('hud-best')!;
  const hudLast = document.getElementById('hud-last')!;
  const hudSpeed = document.getElementById('hud-speed')!;
  const hudSpeedBar = document.getElementById('hud-speed-bar') as HTMLElement;
  const hudGhostCount = document.getElementById('hud-ghost-count')!;
  const hudAirborne = document.getElementById('hud-airborne')!;
  const hudDrift = document.getElementById('hud-drift')!;
  const btnRaceStart = document.getElementById('btn-race-start')!;
  const btnToggleAudio = document.getElementById('btn-toggle-audio')!;
  const btnToggleGhosts = document.getElementById('btn-toggle-ghosts')!;
  const btnReset = document.getElementById('btn-reset')!;
  const btnClearGhosts = document.getElementById('btn-clear-ghosts')!;
  const btnToggleDebug = document.getElementById('btn-toggle-debug')!;
  const btnTune = document.getElementById('btn-tune')!;
  const debugPanel = document.getElementById('debug-panel')!;
  const tunePanel = document.getElementById('tune-panel')!;
  const tuneControls = document.getElementById('tune-controls')!;
  const btnTuneReset = document.getElementById('btn-tune-reset')!;
  const countdownBanner = document.getElementById('countdown-banner')!;
  const toastEl = document.getElementById('toast')!;

  let toastTimer: number | null = null;
  const showToast = (msg: string, ms = 2400): void => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, ms);
  };

  // Mutable live-tunable parameter objects
  const physicsParams: PhysicsParams = { ...DEFAULT_PHYSICS_PARAMS };
  const cameraParams: CameraParams = { ...DEFAULT_CAMERA_PARAMS };
  mountTunePanel(tuneControls, btnTuneReset, physicsParams, cameraParams);

  // 1. Three.js Renderer & Scene
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1c2633');
  scene.fog = new THREE.Fog('#1c2633', 95, 195);

  // Lighting: bright toy-tabletop overhead daylight + crisp directional shadow
  const hemiLight = new THREE.HemisphereLight('#f2f6ff', '#2b3d32', 0.92);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#fff8eb', 1.65);
  sunLight.position.set(28, 56, 26);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 140;
  const d = 62;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  // 2. Build Figure-8 Track & Load Sculta Low-Poly Car GLB
  const track = buildFigureEightTrack();
  scene.add(track.group);

  const carTemplate = await loadCarAsset('./assets/car.glb');
  const playerRig = createCarRig(carTemplate, { ghost: false });
  scene.add(playerRig.root);

  const skidMarks = new SkidMarkSystem(700);
  scene.add(skidMarks.mesh);

  // 3. Rapier 3D Physics + Arcade Controller
  const physics = await ArcadeCarPhysics.create(
    track.colliderData,
    track.spawn,
    physicsParams,
  );

  // 3.5. Optional Rapier Physics Wireframe & Contact Debug Overlay (P key)
  const physicsDebug = new PhysicsDebugOverlay(
    debugPanel,
    track.colliderData.wallVertices,
    track.colliderData.wallIndices,
  );
  scene.add(physicsDebug.group);

  // Helper to fade player car body slightly when Physics Debug is ON so the Rapier hull shows inside
  const setCarDebugXray = (enabled: boolean): void => {
    playerRig.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material;
        if (mat && !Array.isArray(mat) && 'opacity' in mat) {
          const m = mat as THREE.MeshStandardMaterial;
          m.transparent = enabled;
          m.opacity = enabled ? 0.38 : 1.0;
          m.needsUpdate = true;
        }
      }
    });
  };

  // 4. Dynamic Overhead Camera
  const dynamicCamera = new DynamicOverheadCamera(
    window.innerWidth / window.innerHeight,
    cameraParams,
  );
  dynamicCamera.snapTo(track.spawn.position, cameraParams);

  // 4.5. Web Audio SFX Engine (preloads single ID3-stripped sfx-bundle.bin)
  const audio = new AudioEngine();
  void audio.preload('./assets/sfx-bundle.bin');
  const updateAudioHud = (): void => {
    btnToggleAudio.textContent = `SFX: ${audio.isMuted ? 'OFF' : 'ON'}`;
  };
  updateAudioHud();

  // 5. Lap Tracker & Deterministic Multi-Ghost System
  const lapTracker = new LapTracker(track.startGate, track.checkpoints);
  const ghostRecorder = new GhostRecorder();
  const ghostPlayer = new MultiGhostPlayer(carTemplate);
  scene.add(ghostPlayer.group);

  const loadedGhosts = ghostPlayer.loadFromStorage();
  if (loadedGhosts > 0) {
    lapTracker.setBestTime(ghostPlayer.getBestTime());
    hudBest.textContent = formatLapTime(lapTracker.bestLapSec);
  }
  const updateGhostHud = (): void => {
    hudGhostCount.textContent = `Ghosts: ${ghostPlayer.count}`;
    btnToggleGhosts.textContent = `Ghosts: ${ghostPlayer.isVisible ? 'ON' : 'OFF'}`;
  };
  updateGhostHud();

  let simTick = 0;
  let ghostColorCursor = loadedGhosts + 1;
  let skidTickCounter = 0;
  let wasBraking = false;
  let countdownLocked = false;
  let countdownTimers: number[] = [];

  const clearCountdown = (): void => {
    for (const id of countdownTimers) window.clearTimeout(id);
    countdownTimers = [];
    countdownLocked = false;
    countdownBanner.hidden = true;
    countdownBanner.classList.remove('go');
  };

  const resetCar = (silent = false): void => {
    clearCountdown();
    physics.reset();
    ghostRecorder.reset();
    lapTracker.reset(simTick, track.spawn.position);
    dynamicCamera.snapTo(track.spawn.position, cameraParams);
    wasBraking = false;
    if (!silent) showToast('Reset to Start Line', 1200);
  };

  const startRaceCountdown = (): void => {
    audio.unlock();
    resetCar(true);
    countdownLocked = true;

    const steps: Array<{ ms: number; label: string; isGo: boolean }> = [
      { ms: 0, label: '3', isGo: false },
      { ms: 820, label: '2', isGo: false },
      { ms: 1640, label: '1', isGo: false },
      { ms: 2460, label: 'GO!', isGo: true },
    ];

    for (const s of steps) {
      countdownTimers.push(
        window.setTimeout(() => {
          countdownBanner.textContent = s.label;
          countdownBanner.classList.toggle('go', s.isGo);
          countdownBanner.hidden = false;
          audio.playCountdownPip(s.isGo);
          if (s.isGo) {
            countdownLocked = false;
          }
        }, s.ms),
      );
    }

    countdownTimers.push(
      window.setTimeout(() => {
        countdownBanner.hidden = true;
        countdownBanner.classList.remove('go');
      }, 3250),
    );
  };

  const toggleAudio = (): void => {
    audio.unlock();
    audio.toggleMute();
    updateAudioHud();
  };

  const toggleGhosts = (): void => {
    ghostPlayer.setVisible(!ghostPlayer.isVisible);
    updateGhostHud();
  };

  const toggleTune = (): void => {
    tunePanel.hidden = !tunePanel.hidden;
  };

  const toggleDebug = (): void => {
    const on = physicsDebug.toggle();
    setCarDebugXray(on);
    btnToggleDebug.textContent = `Debug: ${on ? 'ON' : 'OFF'}`;
  };

  btnRaceStart.addEventListener('click', () => {
    startRaceCountdown();
    btnRaceStart.blur();
  });
  btnToggleAudio.addEventListener('click', () => {
    toggleAudio();
    btnToggleAudio.blur();
  });
  btnReset.addEventListener('click', () => {
    resetCar();
    btnReset.blur();
  });
  btnToggleGhosts.addEventListener('click', () => {
    toggleGhosts();
    btnToggleGhosts.blur();
  });
  btnClearGhosts.addEventListener('click', () => {
    ghostPlayer.clearAll();
    lapTracker.setBestTime(null);
    hudBest.textContent = formatLapTime(null);
    updateGhostHud();
    showToast('Cleared all saved ghosts', 1500);
    btnClearGhosts.blur();
  });
  btnToggleDebug.addEventListener('click', () => {
    toggleDebug();
    btnToggleDebug.blur();
  });
  btnTune.addEventListener('click', () => {
    toggleTune();
    btnTune.blur();
  });

  const inputManager = new InputManager({
    onReset: () => resetCar(),
    onToggleGhosts: toggleGhosts,
    onToggleTune: toggleTune,
    onHorn: () => audio.playHorn(),
    onToggleMute: toggleAudio,
    onStartCountdown: startRaceCountdown,
    onToggleDebug: toggleDebug,
    onAnyGesture: () => audio.unlock(),
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h);
    dynamicCamera.resize(w / h);
  });

  // 6. Fixed-Timestep Game Loop (60 Hz simulation + interpolated rendering)
  let lastFrameMs = performance.now();
  let accumulator = 0;

  const interpPos = new THREE.Vector3();
  const interpQuat = new THREE.Quaternion();
  const carVel = new THREE.Vector3();
  const carForward = new THREE.Vector3();
  const tickPos = new THREE.Vector3();

  // Start initial lap state cleanly
  lapTracker.reset(simTick, track.spawn.position);

  const frame = (nowMs: number): void => {
    requestAnimationFrame(frame);

    // Clamp delta to prevent spiral-of-death after tab switch or hiccups
    const frameDt = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    accumulator += frameDt;

    const input = inputManager.sample();
    const simInput = countdownLocked
      ? { throttle: 0, brake: 1, steer: input.steer, drift: false }
      : input;

    // Fixed-tick physics & deterministic ghost recording
    while (accumulator >= FIXED_DT) {
      physics.step(simInput, physicsParams);
      simTick++;

      // Trigger wall-bump & jump-landing SFX on fresh impacts
      const wallImpact = physics.consumeWallImpactSpeed();
      if (wallImpact > 0) {
        audio.playWallBump(wallImpact);
      }
      const landImpact = physics.consumeLandingIntensity();
      if (landImpact > 0) {
        audio.playJumpLand(landImpact);
      }

      tickPos.set(physics.currPose.px, physics.currPose.py, physics.currPose.pz);

      const wasStarted = lapTracker.lapStarted;
      const completed = lapTracker.update(simTick, tickPos);

      if (!wasStarted && lapTracker.lapStarted) {
        // Just crossed Start/Finish for the first time — begin recording tick 0
        ghostRecorder.reset();
        ghostRecorder.recordTick(physics.currPose);
      } else if (lapTracker.lapStarted) {
        if (completed) {
          // Finalize completed lap as a new ghost and start recording next lap immediately
          ghostRecorder.recordTick(physics.currPose);
          const rec = ghostRecorder.finalize(
            completed.lapNumber,
            completed.lapTimeSec,
            ghostColorCursor++,
          );
          ghostPlayer.addRecording(rec, completed.isNewBest);
          ghostPlayer.saveToStorage();
          updateGhostHud();

          hudLap.textContent = String(lapTracker.lapNumber);
          hudBest.textContent = formatLapTime(lapTracker.bestLapSec);
          hudLast.textContent = formatLapTime(lapTracker.lastLapSec);
          showToast(
            completed.isNewBest
              ? `LAP ${completed.lapNumber}: ${formatLapTime(completed.lapTimeSec)} — NEW BEST!`
              : `LAP ${completed.lapNumber}: ${formatLapTime(completed.lapTimeSec)}`,
          );

          ghostRecorder.reset();
          ghostRecorder.recordTick(physics.currPose);
        } else {
          ghostRecorder.recordTick(physics.currPose);
        }
      }

      // Drop continuous rear-tire skidmarks aligned along the tire travel vector when drifting
      const telem = physics.getTelemetry();
      // Play brake chirp on rising edge of hard braking
      if (telem.braking && !wasBraking && telem.grounded && telem.speed > 5.5) {
        audio.playBrake();
      }
      wasBraking = telem.braking;

      if (telem.drifting && telem.grounded && telem.speed > 2.5) {
        skidTickCounter++;
        const v = physics.getVelocity(carVel);
        // PlaneGeometry(0.24, 0.72) rotated -PI/2 around X runs along local Z;
        // rotating around +Y by atan2(vx, vz) aligns local Z directly along (vx, vz).
        const travelYaw = Math.atan2(v.x, v.z);
        const stepLenScale = Math.max(0.5, (telem.speed * FIXED_DT) / 0.55);
        for (const wp of telem.rearWheelWorldPositions) {
          const groundY = track.sampleHeight(wp.x, wp.z);
          skidMarks.addMark(wp.x, groundY, wp.z, travelYaw, stepLenScale);
        }
      }

      accumulator -= FIXED_DT;
    }

    // Interpolate player car smoothly between prevPose and currPose
    const alpha = accumulator / FIXED_DT;
    const anim = physics.getInterpolatedPose(alpha, interpPos, interpQuat);
    playerRig.root.position.copy(interpPos);
    playerRig.root.quaternion.copy(interpQuat);
    playerRig.setWheelAnimation(anim.steerAngle, anim.wheelSpin);

    // Subtle visual body lean when drifting/cornering for extra arcade juice
    const telemetry = physics.getTelemetry();
    const targetRoll = THREE.MathUtils.clamp(-telemetry.lateralSpeed * 0.015, -0.14, 0.14);
    const targetPitch = THREE.MathUtils.clamp(
      (input.throttle - input.brake) * -0.045,
      -0.06,
      0.06,
    );
    playerRig.setVisualPitchRoll(targetPitch, targetRoll);

    // Update all ghosts deterministically using exact simulation lap time
    const lapElapsedSec = lapTracker.getLapElapsedSec(simTick, alpha);
    ghostPlayer.update(lapElapsedSec);

    // Update dynamic overhead camera (look-ahead + speed-responsive zoom)
    physics.getVelocity(carVel);
    carForward.set(0, 0, -1).applyQuaternion(interpQuat).normalize();
    dynamicCamera.update(
      frameDt,
      interpPos,
      carVel,
      carForward,
      physicsParams.maxSpeed,
      cameraParams,
    );

    // Update continuous engine idle/rev crossfade & drift skid audio
    // (Allow revving the engine in place during 3-2-1 countdown!)
    audio.updateCarLoops(frameDt, {
      speedRatio: telemetry.speed / Math.max(1, physicsParams.maxSpeed),
      throttle: input.throttle,
      grounded: telemetry.grounded,
      drifting: telemetry.drifting,
      lateralSpeed: telemetry.lateralSpeed,
    });

    // Update Rapier physics debug wireframe & contact gizmos when toggled on (P)
    physicsDebug.update(physics, interpPos);

    // Update HUD
    hudTime.textContent = formatLapTime(lapElapsedSec);
    const kmh = Math.round(telemetry.speed * 3.6);
    hudSpeed.textContent = String(kmh);
    hudSpeedBar.style.width = `${Math.min(100, (telemetry.speed / physicsParams.maxSpeed) * 100)}%`;
    hudAirborne.hidden = telemetry.grounded || interpPos.y < 0.7;
    hudDrift.hidden = !telemetry.drifting;

    renderer.render(scene, dynamicCamera.camera);
  };

  requestAnimationFrame(frame);

  // Clean up on HMR reload if Bun hot-reloads
  window.addEventListener('beforeunload', () => {
    clearCountdown();
    audio.dispose();
    inputManager.dispose();
  });
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Mini Racer:', err);
});
