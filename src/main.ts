import * as THREE from 'three';
import {
  DEFAULT_CAMERA_PARAMS,
  DEFAULT_PHYSICS_PARAMS,
  FIXED_DT,
  type CameraParams,
  type PhysicsParams,
} from './types';
import type { BuiltTrack, TrackSpawn } from './track/trackTypes';
import {
  CAR_CATALOG,
  getCarById,
  getCarPhysicsParams,
  getCarStats,
  type CarDefinition,
  type CarStatId,
} from './data/cars';
import { LEVEL_CATALOG, type LevelDefinition } from './data/levels';
import {
  createCarRig,
  loadCarAsset,
  SkidMarkSystem,
  type CarAssetTemplate,
  type CarVisualRig,
} from './car/carModel';
import { ArcadeCarPhysics } from './physics/arcadeCarPhysics';
import { DynamicOverheadCamera } from './camera/dynamicCamera';
import { GhostRecorder, MultiGhostPlayer, peekBestLapForLevel } from './ghost/ghostSystem';
import { InputManager } from './input/inputManager';
import { TouchControls } from './input/touchControls';
import { formatLapTime, LapTracker } from './race/lapTracker';
import { CheckpointGuide } from './race/checkpointGuide';
import { mountTunePanel } from './ui/tunePanel';
import { AudioEngine } from './audio/audioEngine';
import { PhysicsDebugOverlay } from './debug/physicsDebugOverlay';
import { CarShowroom } from './menu/carShowroom';
import { LevelPreviewCamera } from './menu/levelPreviewCamera';

type AppScreen = 'home' | 'car-select' | 'level-select' | 'racing';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

  // Menu DOM elements
  const menuHomeEl = document.getElementById('menu-home')!;
  const menuCarEl = document.getElementById('menu-car-select')!;
  const menuLevelEl = document.getElementById('menu-level-select')!;
  const homeSelectedCarEl = document.getElementById('home-selected-car')!;
  const homeSelectedLevelEl = document.getElementById('home-selected-level')!;
  const btnHomeRace = document.getElementById('btn-home-race')!;
  const btnHomeCar = document.getElementById('btn-home-car')!;
  const btnHomeLevel = document.getElementById('btn-home-level')!;

  const btnCarBack = document.getElementById('btn-car-back')!;
  const btnCarHonk = document.getElementById('btn-car-honk')!;
  const btnCarPrev = document.getElementById('btn-car-prev')!;
  const btnCarNext = document.getElementById('btn-car-next')!;
  const btnCarToLevel = document.getElementById('btn-car-to-level')!;
  const btnCarConfirm = document.getElementById('btn-car-confirm')!;
  const carIndexEl = document.getElementById('car-index')!;
  const carSubtitleEl = document.getElementById('car-subtitle')!;
  const carNameEl = document.getElementById('car-name')!;
  const carAccentBarEl = document.getElementById('car-accent-bar') as HTMLElement;
  const carStatsCardEl = document.getElementById('car-stats-card') as HTMLElement;
  const carTopSpeedEl = document.getElementById('car-top-speed')!;
  const carStatEls: Record<CarStatId, { bar: HTMLProgressElement; val: HTMLElement }> = {
    speed: {
      bar: document.getElementById('car-stat-speed') as HTMLProgressElement,
      val: document.getElementById('car-stat-speed-val')!,
    },
    accel: {
      bar: document.getElementById('car-stat-accel') as HTMLProgressElement,
      val: document.getElementById('car-stat-accel-val')!,
    },
    grip: {
      bar: document.getElementById('car-stat-grip') as HTMLProgressElement,
      val: document.getElementById('car-stat-grip-val')!,
    },
    handling: {
      bar: document.getElementById('car-stat-handling') as HTMLProgressElement,
      val: document.getElementById('car-stat-handling-val')!,
    },
    drift: {
      bar: document.getElementById('car-stat-drift') as HTMLProgressElement,
      val: document.getElementById('car-stat-drift-val')!,
    },
  };

  const btnLevelBack = document.getElementById('btn-level-back')!;
  const btnLevelPrev = document.getElementById('btn-level-prev')!;
  const btnLevelNext = document.getElementById('btn-level-next')!;
  const btnLevelToCar = document.getElementById('btn-level-to-car')!;
  const btnLevelConfirm = document.getElementById('btn-level-confirm')!;
  const levelIndexEl = document.getElementById('level-index')!;
  const levelSubtitleEl = document.getElementById('level-subtitle')!;
  const levelNameEl = document.getElementById('level-name')!;
  const levelBestTimeEl = document.getElementById('level-best-time')!;
  const levelAccentBarEl = document.getElementById('level-accent-bar') as HTMLElement;

  // Racing HUD DOM elements
  const hudEl = document.getElementById('hud')!;
  const hudLap = document.getElementById('hud-lap')!;
  const hudTime = document.getElementById('hud-time')!;
  const hudBest = document.getElementById('hud-best')!;
  const hudLast = document.getElementById('hud-last')!;
  const hudCp = document.getElementById('hud-cp')!;
  const hudSpeed = document.getElementById('hud-speed')!;
  const hudSpeedBar = document.getElementById('hud-speed-bar') as HTMLElement;
  const hudGhostCount = document.getElementById('hud-ghost-count')!;
  const hudAirborne = document.getElementById('hud-airborne')!;
  const hudDrift = document.getElementById('hud-drift')!;
  const hudOffTrack = document.getElementById('hud-offtrack')!;
  const btnMenu = document.getElementById('btn-menu')!;
  const btnRaceStart = document.getElementById('btn-race-start')!;
  const btnToggleAudio = document.getElementById('btn-toggle-audio')!;
  const btnToggleGhosts = document.getElementById('btn-toggle-ghosts')!;
  const btnReset = document.getElementById('btn-reset')!;
  const btnClearGhosts = document.getElementById('btn-clear-ghosts')!;
  const btnToggleDebug = document.getElementById('btn-toggle-debug')!;
  const btnTune = document.getElementById('btn-tune')!;
  const btnMobileReset = document.getElementById('btn-mobile-reset')!;
  const btnMobileMenu = document.getElementById('btn-mobile-menu')!;
  const debugPanel = document.getElementById('debug-panel')!;
  const tunePanel = document.getElementById('tune-panel')!;
  const tuneControls = document.getElementById('tune-controls')!;
  const btnTuneReset = document.getElementById('btn-tune-reset')!;
  const btnTuneClose = document.getElementById('btn-tune-close')!;
  const countdownBanner = document.getElementById('countdown-banner')!;
  const checkpointWarningEl = document.getElementById('checkpoint-warning')!;
  const checkpointWarningTextEl = document.getElementById('checkpoint-warning-text')!;
  const toastEl = document.getElementById('toast')!;

  // Mobile / compact Race Options modal elements
  const raceMenuDialog = document.getElementById('race-menu-dialog') as HTMLDialogElement;
  const dialogBestEl = document.getElementById('dialog-best')!;
  const dialogLastEl = document.getElementById('dialog-last')!;
  const dialogGhostCountEl = document.getElementById('dialog-ghost-count')!;
  const btnDialogClose = document.getElementById('btn-dialog-close')!;
  const btnDialogResume = document.getElementById('btn-dialog-resume')!;
  const btnDialogRaceStart = document.getElementById('btn-dialog-race-start')!;
  const btnDialogReset = document.getElementById('btn-dialog-reset')!;
  const btnDialogAudio = document.getElementById('btn-dialog-audio')!;
  const btnDialogGhosts = document.getElementById('btn-dialog-ghosts')!;
  const btnDialogAutoGas = document.getElementById('btn-dialog-auto-gas')!;
  const btnDialogClearGhosts = document.getElementById('btn-dialog-clear-ghosts')!;
  const btnDialogTune = document.getElementById('btn-dialog-tune')!;
  const btnDialogDebug = document.getElementById('btn-dialog-debug')!;
  const btnDialogMainMenu = document.getElementById('btn-dialog-main-menu')!;

  // Touch driving controls
  const touchControls = new TouchControls(
    {
      root: document.getElementById('touch-controls')!,
      steerPad: document.getElementById('touch-steer-pad')!,
      steerLeft: document.getElementById('touch-steer-left')!,
      steerRight: document.getElementById('touch-steer-right')!,
      pedals: document.getElementById('touch-pedals')!,
      gasBtn: document.getElementById('touch-gas')!,
      brakeBtn: document.getElementById('touch-brake')!,
      driftBtn: document.getElementById('touch-drift')!,
    },
    { onAnyGesture: () => audio.unlock() },
  );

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

  // 1. Three.js Renderer & Track Scene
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

  const trackScene = new THREE.Scene();
  trackScene.background = new THREE.Color('#1c2633');
  trackScene.fog = new THREE.Fog('#1c2633', 135, 320);

  const hemiLight = new THREE.HemisphereLight('#f2f6ff', '#2b3d32', 0.92);
  trackScene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#fff8eb', 1.65);
  sunLight.position.set(28, 56, 26);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 150;
  const d = 64;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0005;
  trackScene.add(sunLight);

  const updateTrackLighting = (built: BuiltTrack): void => {
    const ext = built.shadowExtent ?? 64;
    sunLight.position.set(ext * 0.44, ext * 0.88, ext * 0.41);
    sunLight.shadow.camera.left = -ext;
    sunLight.shadow.camera.right = ext;
    sunLight.shadow.camera.top = ext;
    sunLight.shadow.camera.bottom = -ext;
    sunLight.shadow.camera.far = Math.max(150, ext * 2.6);
    sunLight.shadow.camera.updateProjectionMatrix();
  };

  // 2. Cameras & Car Showroom Scene
  const aspect = window.innerWidth / window.innerHeight;
  const dynamicCamera = new DynamicOverheadCamera(aspect, cameraParams);
  const levelPreviewCamera = new LevelPreviewCamera(aspect);
  const carShowroom = new CarShowroom(aspect);

  // 3. Web Audio SFX Engine (preloads single ID3-stripped sfx-bundle.bin)
  const audio = new AudioEngine();
  void audio.preload('./assets/sfx-bundle.bin');
  const updateAudioHud = (): void => {
    const label = `SFX: ${audio.isMuted ? 'OFF' : 'ON'}`;
    btnToggleAudio.textContent = label;
    btnDialogAudio.textContent = label;
  };
  updateAudioHud();

  const updateAutoGasHud = (): void => {
    btnDialogAutoGas.textContent = `Auto-Gas: ${touchControls.isAutoGas ? 'ON' : 'OFF'}`;
    btnDialogAutoGas.classList.toggle('is-active', touchControls.isAutoGas);
  };
  updateAutoGasHud();

  // 4. Car Asset Cache & Active Selection State
  let selectedCarIndex = 0;
  let selectedLevelIndex = 0;
  const carTemplateCache = new Map<string, CarAssetTemplate>();
  const carTemplatePromises = new Map<string, Promise<CarAssetTemplate>>();

  const loadCarTemplateFor = (car: CarDefinition): Promise<CarAssetTemplate> => {
    const cached = carTemplateCache.get(car.id);
    if (cached) return Promise.resolve(cached);
    const inflight = carTemplatePromises.get(car.id);
    if (inflight) return inflight;
    const promise = loadCarAsset(car.assetUrl)
      .then((loaded) => {
        carTemplateCache.set(car.id, loaded);
        return loaded;
      })
      .catch((err) => {
        carTemplatePromises.delete(car.id);
        throw err;
      });
    carTemplatePromises.set(car.id, promise);
    return promise;
  };

  // Initial level & car setup (fetch prop asset bundle and active car GLB in parallel)
  let activeLevelDef: LevelDefinition = LEVEL_CATALOG[selectedLevelIndex]!;
  let activeCarDef: CarDefinition = CAR_CATALOG[selectedCarIndex]!;
  const [initialTrack, initialCarTemplate] = await Promise.all([
    activeLevelDef.build(),
    loadCarTemplateFor(activeCarDef),
  ]);
  let track: BuiltTrack = initialTrack;
  trackScene.add(track.group);
  updateTrackLighting(track);

  let activeCarTemplate = initialCarTemplate;
  carShowroom.setCar(activeCarTemplate);

  // Warm the remaining car GLBs in the background so cycling in Car Select is instantaneous
  for (const car of CAR_CATALOG) {
    if (car.id !== activeCarDef.id) {
      void loadCarTemplateFor(car);
    }
  }

  let playerRig: CarVisualRig = createCarRig(activeCarTemplate, {
    ghost: false,
    rideHeightOffset: activeCarDef.rideHeightOffset,
  });
  trackScene.add(playerRig.root);

  const skidMarks = new SkidMarkSystem(2400);
  trackScene.add(skidMarks.mesh);

  let physics = await ArcadeCarPhysics.create(track.colliderData, track.spawn, physicsParams);
  let physicsDebug = new PhysicsDebugOverlay(
    debugPanel,
    track.colliderData.wallVertices,
    track.colliderData.wallIndices,
    track.propAssetStats,
  );
  trackScene.add(physicsDebug.group);

  let lapTracker = new LapTracker(track.startGate, track.checkpoints);
  const checkpointGuide = new CheckpointGuide();
  trackScene.add(checkpointGuide.group);
  const ghostRecorder = new GhostRecorder();
  const ghostPlayer = new MultiGhostPlayer(
    activeCarTemplate,
    {
      getCachedTemplate: (carId) => carTemplateCache.get(getCarById(carId).id) ?? null,
      loadTemplate: (carId) => loadCarTemplateFor(getCarById(carId)),
      getRideHeightOffset: (carId) => getCarById(carId).rideHeightOffset,
    },
    activeLevelDef.id,
  );
  trackScene.add(ghostPlayer.group);

  let simTick = 0;
  let ghostColorCursor = 1;
  let lastSkidSimTime = -FIXED_DT;
  let wasBraking = false;
  let countdownLocked = false;
  let countdownTimers: number[] = [];
  let screen: AppScreen = 'home';
  let racePaused = false;

  // Fall-off respawn state (used by open-edge tracks with drop-offs)
  const lastSafePos = new THREE.Vector3().copy(track.spawn.position);
  let respawnActive = false;
  let respawnRemainingSec = 0;
  let respawnTarget: TrackSpawn | null = null;

  const clearRespawn = (): void => {
    respawnActive = false;
    respawnRemainingSec = 0;
    respawnTarget = null;
    if (screen === 'racing') {
      playerRig.root.visible = true;
    }
  };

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

  const updateGhostHud = (): void => {
    const countLabel = `Ghosts: ${ghostPlayer.count}`;
    const toggleLabel = `Ghosts: ${ghostPlayer.isVisible ? 'ON' : 'OFF'}`;
    hudGhostCount.textContent = countLabel;
    dialogGhostCountEl.textContent = countLabel;
    btnToggleGhosts.textContent = toggleLabel;
    btnDialogGhosts.textContent = toggleLabel;
  };

  const updateCheckpointHud = (): void => {
    hudCp.textContent = `${lapTracker.nextCheckpointIndex} / ${lapTracker.totalCheckpoints}`;
    const missed = screen === 'racing' && lapTracker.missedCheckpoint;
    hudCp.classList.toggle('warning', missed);
    if (missed) {
      checkpointWarningTextEl.textContent = `MISSED CHECKPOINT ${lapTracker.nextCheckpointIndex + 1} — FOLLOW ARROW`;
      checkpointWarningEl.hidden = false;
    } else {
      checkpointWarningEl.hidden = true;
    }
  };

  const syncGhostsForActiveLevel = (): void => {
    ghostPlayer.setLevelId(activeLevelDef.id);
    const loaded = ghostPlayer.loadFromStorage();
    ghostColorCursor = loaded + 1;
    lapTracker.setBestTime(ghostPlayer.getBestTime());
    hudBest.textContent = formatLapTime(lapTracker.bestLapSec);
    hudLast.textContent = formatLapTime(null);
    hudLap.textContent = '1';
    updateCheckpointHud();
    updateGhostHud();
  };
  syncGhostsForActiveLevel();

  const clearCountdown = (): void => {
    for (const id of countdownTimers) window.clearTimeout(id);
    countdownTimers = [];
    countdownLocked = false;
    countdownBanner.hidden = true;
    countdownBanner.classList.remove('go');
  };

  const resetCar = (silent = false): void => {
    clearCountdown();
    clearRespawn();
    physics.reset();
    lastSafePos.copy(track.spawn.position);
    skidMarks.endAll();
    lastSkidSimTime = (simTick - 1) * FIXED_DT;
    ghostRecorder.reset();
    lapTracker.reset(simTick, track.spawn.position);
    checkpointGuide.hide();
    updateCheckpointHud();
    dynamicCamera.snapTo(track.spawn.position, cameraParams);
    wasBraking = false;
    if (!silent) showToast('Reset to Start Line', 1200);
  };

  let carLoadSeq = 0;
  const applySelectedCar = async (car: CarDefinition): Promise<void> => {
    const seq = ++carLoadSeq;
    activeCarDef = car;
    const loadedTemplate = await loadCarTemplateFor(car);
    if (seq !== carLoadSeq) return;
    activeCarTemplate = loadedTemplate;
    carShowroom.setCar(activeCarTemplate);

    // Apply car-specific physics overrides if provided
    Object.assign(physicsParams, getCarPhysicsParams(car));

    // Rebuild player visual rig cleanly
    skidMarks.endAll();
    trackScene.remove(playerRig.root);
    playerRig = createCarRig(activeCarTemplate, {
      ghost: false,
      rideHeightOffset: car.rideHeightOffset,
    });
    playerRig.root.visible = screen === 'racing';
    trackScene.add(playerRig.root);
    if (physicsDebug.isVisible) {
      setCarDebugXray(true);
    }
  };

  let levelLoadSeq = 0;
  const applySelectedLevel = async (level: LevelDefinition): Promise<void> => {
    if (level.id === activeLevelDef.id) return;
    const seq = ++levelLoadSeq;
    const nextTrack = await level.build();
    if (seq !== levelLoadSeq) {
      nextTrack.dispose();
      return;
    }

    activeLevelDef = level;

    // Dispose old track & rebuild Rapier world cleanly for the newly selected level
    trackScene.remove(track.group);
    track.dispose();
    track = nextTrack;
    trackScene.add(track.group);
    updateTrackLighting(track);

    skidMarks.clear();
    const debugWasOn = physicsDebug.isVisible;
    trackScene.remove(physicsDebug.group);

    physics = await ArcadeCarPhysics.create(track.colliderData, track.spawn, physicsParams);
    physicsDebug = new PhysicsDebugOverlay(
      debugPanel,
      track.colliderData.wallVertices,
      track.colliderData.wallIndices,
      track.propAssetStats,
    );
    physicsDebug.setVisible(debugWasOn);
    trackScene.add(physicsDebug.group);

    lapTracker = new LapTracker(track.startGate, track.checkpoints);
    syncGhostsForActiveLevel();
    resetCar(true);
    levelPreviewCamera.resetAngle();
  };

  // --- Menu UI Sync Helpers ---
  const formatIndex = (idx: number, total: number): string =>
    `${String(idx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;

  const renderMenuMetadata = (): void => {
    const car = CAR_CATALOG[selectedCarIndex]!;
    const level = LEVEL_CATALOG[selectedLevelIndex]!;

    homeSelectedCarEl.textContent = car.name;
    homeSelectedLevelEl.textContent = level.name;

    carIndexEl.textContent = formatIndex(selectedCarIndex, CAR_CATALOG.length);
    carSubtitleEl.textContent = car.subtitle;
    carNameEl.textContent = car.name;
    carAccentBarEl.style.background = `linear-gradient(90deg, ${car.accentColor}, #ffc847)`;

    const carStats = getCarStats(car);
    carStatsCardEl.style.setProperty('--car-accent', car.accentColor);
    carTopSpeedEl.textContent = `${carStats.topSpeedKmh} KM/H`;
    for (const stat of carStats.items) {
      const el = carStatEls[stat.id];
      el.bar.value = stat.rating;
      el.bar.setAttribute('aria-valuetext', stat.ariaValueText);
      el.val.textContent = String(stat.rating);
    }

    levelIndexEl.textContent = formatIndex(selectedLevelIndex, LEVEL_CATALOG.length);
    levelSubtitleEl.textContent = level.subtitle;
    levelNameEl.textContent = level.name;
    levelAccentBarEl.style.background = `linear-gradient(90deg, ${level.accentColor}, #ffc847)`;
    const best = peekBestLapForLevel(level.id);
    levelBestTimeEl.textContent = `BEST: ${formatLapTime(best)}`;
  };

  const setScreen = (next: AppScreen): void => {
    screen = next;
    const isRacing = next === 'racing';

    menuHomeEl.hidden = next !== 'home';
    menuCarEl.hidden = next !== 'car-select';
    menuLevelEl.hidden = next !== 'level-select';
    hudEl.hidden = !isRacing;

    if (!isRacing) {
      if (raceMenuDialog.open) {
        raceMenuDialog.close();
      }
      racePaused = false;
      clearCountdown();
      clearRespawn();
      checkpointGuide.hide();
      checkpointWarningEl.hidden = true;
      skidMarks.endAll();
      tunePanel.hidden = true;
      debugPanel.hidden = true;
      playerRig.root.visible = false;
      ghostPlayer.group.visible = false;
    } else {
      playerRig.root.visible = true;
      ghostPlayer.group.visible = ghostPlayer.isVisible;
      debugPanel.hidden = !physicsDebug.isVisible;
    }

    inputManager.setGameplayEnabled(isRacing && !racePaused);
    audio.setDrivingLoopsActive(isRacing && !racePaused);
    renderMenuMetadata();
  };

  const startRace = (): void => {
    audio.unlock();
    audio.playUiConfirm('primary');
    skidMarks.clear();
    syncGhostsForActiveLevel();
    resetCar(true);
    setScreen('racing');
    // Place car cleanly at start pose before first rendered frame
    const p = physics.currPose;
    playerRig.root.position.set(p.px, p.py, p.pz);
    playerRig.root.quaternion.set(p.qx, p.qy, p.qz, p.qw);
    dynamicCamera.snapTo(track.spawn.position, cameraParams);
  };

  const returnToHomeMenu = (): void => {
    audio.unlock();
    audio.playUiBack();
    setScreen('home');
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

  const cycleCar = (delta: number): void => {
    audio.unlock();
    selectedCarIndex = (selectedCarIndex + delta + CAR_CATALOG.length) % CAR_CATALOG.length;
    audio.playUiTick(delta);
    void applySelectedCar(CAR_CATALOG[selectedCarIndex]!);
    carShowroom.triggerPop();
    renderMenuMetadata();
  };

  const cycleLevel = (delta: number): void => {
    audio.unlock();
    selectedLevelIndex =
      (selectedLevelIndex + delta + LEVEL_CATALOG.length) % LEVEL_CATALOG.length;
    audio.playUiTick(delta);
    void applySelectedLevel(LEVEL_CATALOG[selectedLevelIndex]!);
    renderMenuMetadata();
  };

  const toggleAudio = (): void => {
    audio.unlock();
    const muted = audio.toggleMute();
    updateAudioHud();
    if (!muted) {
      audio.playUiTick();
    }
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
    const label = `Debug: ${on ? 'ON' : 'OFF'}`;
    btnToggleDebug.textContent = label;
    btnDialogDebug.textContent = label;
  };

  const clearGhosts = (): void => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    ghostPlayer.clearAll();
    lapTracker.setBestTime(null);
    hudBest.textContent = formatLapTime(null);
    dialogBestEl.textContent = formatLapTime(null);
    updateGhostHud();
    showToast('Cleared all saved ghosts', 1500);
  };

  const openRaceMenu = (): void => {
    if (screen !== 'racing' || raceMenuDialog.open) return;
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    dialogBestEl.textContent = formatLapTime(lapTracker.bestLapSec);
    dialogLastEl.textContent = formatLapTime(lapTracker.lastLapSec);
    updateGhostHud();
    updateAudioHud();
    updateAutoGasHud();
    btnDialogDebug.textContent = `Debug: ${physicsDebug.isVisible ? 'ON' : 'OFF'}`;
    racePaused = true;
    inputManager.setGameplayEnabled(false);
    audio.setDrivingLoopsActive(false);
    raceMenuDialog.showModal();
  };

  const closeRaceMenu = (): void => {
    if (raceMenuDialog.open) {
      raceMenuDialog.close();
    }
  };

  raceMenuDialog.addEventListener('close', () => {
    raceMenuDialog.returnValue = '';
    racePaused = false;
    lastFrameMs = performance.now();
    accumulator = 0;
    if (screen === 'racing') {
      inputManager.setGameplayEnabled(true);
      audio.setDrivingLoopsActive(true);
    }
  });

  // Fallback for browsers without native <dialog closedby="any"> light-dismiss (e.g. Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutsideDialog = (e: PointerEvent): boolean => {
      const r = raceMenuDialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    raceMenuDialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutsideDialog(e);
    });
    raceMenuDialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutsideDialog(e)) {
        raceMenuDialog.close();
      }
      pressedOutside = false;
    });
  }

  const homeMenuButtons = [btnHomeRace, btnHomeCar, btnHomeLevel];
  let homeMenuIdx = 0;

  const updateHomeMenuSelection = (idx: number): void => {
    homeMenuIdx = (idx + homeMenuButtons.length) % homeMenuButtons.length;
    homeMenuButtons.forEach((btn, i) => {
      btn.classList.toggle('is-selected', i === homeMenuIdx);
    });
  };
  homeMenuButtons.forEach((btn, i) => {
    btn.addEventListener('pointerenter', () => {
      if (i !== homeMenuIdx && audio.isUnlocked) {
        audio.playUiTick(i > homeMenuIdx ? 1 : -1, { gainScale: 0.55 });
      }
      updateHomeMenuSelection(i);
    });
    btn.addEventListener('focus', () => updateHomeMenuSelection(i));
  });
  updateHomeMenuSelection(0);

  // Menu button bindings
  btnHomeRace.addEventListener('click', () => {
    startRace();
    btnHomeRace.blur();
  });
  btnHomeCar.addEventListener('click', () => {
    audio.unlock();
    audio.playUiConfirm();
    setScreen('car-select');
    carShowroom.triggerPop();
    btnHomeCar.blur();
  });
  btnHomeLevel.addEventListener('click', () => {
    audio.unlock();
    audio.playUiConfirm();
    setScreen('level-select');
    btnHomeLevel.blur();
  });

  btnCarBack.addEventListener('click', () => returnToHomeMenu());
  btnCarPrev.addEventListener('click', () => cycleCar(-1));
  btnCarNext.addEventListener('click', () => cycleCar(1));
  btnCarToLevel.addEventListener('click', () => {
    audio.unlock();
    audio.playUiConfirm();
    setScreen('level-select');
  });
  btnCarConfirm.addEventListener('click', () => startRace());
  btnCarHonk.addEventListener('click', () => {
    audio.unlock();
    audio.playHorn();
    carShowroom.triggerPop();
  });

  btnLevelBack.addEventListener('click', () => returnToHomeMenu());
  btnLevelPrev.addEventListener('click', () => cycleLevel(-1));
  btnLevelNext.addEventListener('click', () => cycleLevel(1));
  btnLevelToCar.addEventListener('click', () => {
    audio.unlock();
    audio.playUiConfirm();
    setScreen('car-select');
    carShowroom.triggerPop();
  });
  btnLevelConfirm.addEventListener('click', () => startRace());

  // Racing HUD button bindings
  btnMenu.addEventListener('click', () => {
    returnToHomeMenu();
    btnMenu.blur();
  });
  btnRaceStart.addEventListener('click', () => {
    startRaceCountdown();
    btnRaceStart.blur();
  });
  btnToggleAudio.addEventListener('click', () => {
    toggleAudio();
    btnToggleAudio.blur();
  });
  btnReset.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    resetCar();
    btnReset.blur();
  });
  btnToggleGhosts.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    toggleGhosts();
    btnToggleGhosts.blur();
  });
  btnClearGhosts.addEventListener('click', () => {
    clearGhosts();
    btnClearGhosts.blur();
  });
  btnToggleDebug.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    toggleDebug();
    btnToggleDebug.blur();
  });
  btnTune.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    toggleTune();
    btnTune.blur();
  });
  btnTuneClose.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    tunePanel.hidden = true;
    btnTuneClose.blur();
  });

  // Mobile HUD quick buttons & Race Options modal bindings
  btnMobileReset.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    resetCar();
    btnMobileReset.blur();
  });
  btnMobileMenu.addEventListener('click', () => {
    openRaceMenu();
    btnMobileMenu.blur();
  });
  btnDialogClose.addEventListener('click', () => {
    audio.playUiTick(0, { gainScale: 0.75 });
    closeRaceMenu();
  });
  btnDialogResume.addEventListener('click', () => {
    audio.playUiConfirm('primary');
    closeRaceMenu();
  });
  btnDialogRaceStart.addEventListener('click', () => {
    closeRaceMenu();
    startRaceCountdown();
  });
  btnDialogReset.addEventListener('click', () => {
    audio.playUiTick(0, { gainScale: 0.75 });
    closeRaceMenu();
    resetCar();
  });
  btnDialogAudio.addEventListener('click', () => {
    toggleAudio();
  });
  btnDialogGhosts.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    toggleGhosts();
  });
  btnDialogAutoGas.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    const on = touchControls.toggleAutoGas();
    updateAutoGasHud();
    showToast(on ? 'Auto-Gas ON' : 'Auto-Gas OFF', 1400);
  });
  btnDialogClearGhosts.addEventListener('click', () => {
    clearGhosts();
  });
  btnDialogTune.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    closeRaceMenu();
    tunePanel.hidden = false;
  });
  btnDialogDebug.addEventListener('click', () => {
    audio.unlock();
    audio.playUiTick(0, { gainScale: 0.75 });
    toggleDebug();
  });
  btnDialogMainMenu.addEventListener('click', () => {
    closeRaceMenu();
    returnToHomeMenu();
  });

  const inputManager = new InputManager({
    onReset: () => resetCar(),
    onToggleGhosts: toggleGhosts,
    onToggleTune: toggleTune,
    onHorn: () => audio.playHorn(),
    onToggleMute: toggleAudio,
    onStartCountdown: startRaceCountdown,
    onToggleDebug: toggleDebug,
    onMenu: () => returnToHomeMenu(),
    onAnyGesture: () => audio.unlock(),
  });
  inputManager.attachTouchControls(touchControls);

  // Touch swipe navigation on Car Select & Level Select screens
  let swipePointerId: number | null = null;
  let swipeStartX = 0;
  let swipeStartY = 0;
  const handleCanvasSwipeDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
    if (screen !== 'car-select' && screen !== 'level-select') return;
    if (swipePointerId !== null) return;
    swipePointerId = e.pointerId;
    swipeStartX = e.clientX;
    swipeStartY = e.clientY;
  };
  const handleCanvasSwipeUp = (e: PointerEvent): void => {
    if (e.pointerId !== swipePointerId) return;
    swipePointerId = null;
    if (screen !== 'car-select' && screen !== 'level-select') return;
    const dx = e.clientX - swipeStartX;
    const dy = e.clientY - swipeStartY;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      const delta = dx < 0 ? 1 : -1;
      if (screen === 'car-select') {
        cycleCar(delta);
      } else {
        cycleLevel(delta);
      }
    }
  };
  const handleCanvasSwipeCancel = (e: PointerEvent): void => {
    if (e.pointerId === swipePointerId) swipePointerId = null;
  };
  canvas.addEventListener('pointerdown', handleCanvasSwipeDown, { passive: true });
  canvas.addEventListener('pointerup', handleCanvasSwipeUp, { passive: true });
  canvas.addEventListener('pointercancel', handleCanvasSwipeCancel, { passive: true });

  // Keyboard navigation while in menus (ignores key repeat so holding arrows never cycles endlessly)
  const handleMenuKeyDown = (e: KeyboardEvent): void => {
    if (screen === 'racing') return;

    // Prevent browser scrolling on arrow/space even while a key is held down
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space' ||
      e.code === 'Enter'
    ) {
      e.preventDefault();
    }

    if (e.repeat) return;

    if (screen === 'home') {
      if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        audio.unlock();
        updateHomeMenuSelection(homeMenuIdx + 1);
        audio.playUiTick(1);
      } else if (e.code === 'ArrowUp' || e.code === 'KeyW') {
        audio.unlock();
        updateHomeMenuSelection(homeMenuIdx - 1);
        audio.playUiTick(-1);
      } else if (e.code === 'Enter' || e.code === 'Space') {
        homeMenuButtons[homeMenuIdx]?.click();
      }
      return;
    }
    if (screen === 'car-select') {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        cycleCar(-1);
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        cycleCar(1);
      } else if (e.code === 'KeyH') {
        audio.unlock();
        audio.playHorn();
        carShowroom.triggerPop();
      } else if (e.code === 'Enter') {
        startRace();
      } else if (e.code === 'Escape') {
        returnToHomeMenu();
      }
      return;
    }
    if (screen === 'level-select') {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        cycleLevel(-1);
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        cycleLevel(1);
      } else if (e.code === 'Enter') {
        startRace();
      } else if (e.code === 'Escape') {
        returnToHomeMenu();
      }
    }
  };
  window.addEventListener('keydown', handleMenuKeyDown);

  const handleViewportResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w <= 0 || h <= 0) return;
    const nextAspect = w / h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    dynamicCamera.resize(nextAspect);
    levelPreviewCamera.resize(nextAspect);
    carShowroom.resize(nextAspect);
  };
  window.addEventListener('resize', handleViewportResize);
  window.addEventListener('orientationchange', handleViewportResize);

  // Boot onto the Main Menu!
  setScreen('home');

  // 6. Main Loop (renders Showroom, Sweeping Level Preview, or Active Race)
  let lastFrameMs = performance.now();
  let accumulator = 0;

  const interpPos = new THREE.Vector3();
  const interpQuat = new THREE.Quaternion();
  const carVel = new THREE.Vector3();
  const carForward = new THREE.Vector3();
  const tickPos = new THREE.Vector3();
  const skidPosePos = new THREE.Vector3();
  const skidPoseQuat = new THREE.Quaternion();
  const skidWheelOffset = new THREE.Vector3();
  const zeroVec = new THREE.Vector3();
  const respawnForward = new THREE.Vector3();

  const updateSkidMarksForPose = (
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    grounded: boolean,
    drifting: boolean,
    speed: number,
    lateralSpeed: number,
    dt: number,
  ): void => {
    if (!grounded || speed <= 2.0) {
      skidMarks.endAll();
      return;
    }

    const baseIntensity =
      drifting && speed > 2.5
        ? Math.min(1, Math.max(0.45, Math.abs(lateralSpeed) / 9.0))
        : 0;
    const loadBias =
      baseIntensity > 0 ? Math.max(-0.1, Math.min(0.1, lateralSpeed * 0.015)) : 0;

    for (let i = 0; i < 2; i++) {
      const anchor = playerRig.rearWheelAnchors[i]!;
      skidWheelOffset
        .set(anchor.x, -activeCarDef.rideHeightOffset, anchor.z)
        .applyQuaternion(quat);
      const wheelIntensity =
        baseIntensity > 0
          ? Math.max(0, Math.min(1, baseIntensity * (i === 0 ? 1 - loadBias : 1 + loadBias)))
          : 0;
      skidMarks.updateChannel(
        i,
        pos.x + skidWheelOffset.x,
        pos.z + skidWheelOffset.z,
        anchor.width * 1.12,
        wheelIntensity,
        dt,
        track.sampleHeight,
      );
    }
  };

  const frame = (nowMs: number): void => {
    requestAnimationFrame(frame);

    const frameDt = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    if (screen === 'car-select') {
      accumulator = 0;
      carShowroom.update(frameDt);
      renderer.render(carShowroom.scene, carShowroom.camera);
      return;
    }

    if (screen === 'home' || screen === 'level-select') {
      accumulator = 0;
      levelPreviewCamera.update(frameDt, track.previewCamera);
      renderer.render(trackScene, levelPreviewCamera.camera);
      return;
    }

    if (racePaused) {
      accumulator = 0;
      renderer.render(trackScene, dynamicCamera.camera);
      return;
    }

    // --- Active Racing Simulation (Fixed 60 Hz timestep + interpolated render) ---
    accumulator += frameDt;
    const input = inputManager.sample();
    const simInput = countdownLocked
      ? { throttle: 0, brake: 0, steer: input.steer, drift: false, hold: true }
      : input;

    while (accumulator >= FIXED_DT) {
      if (respawnActive) {
        simTick++;
        respawnRemainingSec -= FIXED_DT;
        if (lapTracker.lapStarted) {
          ghostRecorder.recordTick(physics.currPose);
        }
        if (respawnRemainingSec <= 0 && respawnTarget) {
          physics.teleportTo(respawnTarget.position, respawnTarget.headingYaw);
          lapTracker.syncPosition(respawnTarget.position);
          lastSafePos.copy(respawnTarget.position);
          skidMarks.endAll();
          lastSkidSimTime = (simTick - 1) * FIXED_DT;
          wasBraking = false;
          respawnActive = false;
          respawnTarget = null;
          playerRig.root.visible = true;
          audio.playCountdownPip(false);
        }
        accumulator -= FIXED_DT;
        continue;
      }

      const offTrackFactor = track.sampleOffTrack
        ? track.sampleOffTrack(physics.currPose.px, physics.currPose.pz)
        : 0;
      physics.step(simInput, physicsParams, offTrackFactor);
      simTick++;

      const wallImpact = physics.consumeWallImpactSpeed();
      if (wallImpact > 0) {
        audio.playWallBump(wallImpact);
      }
      const landImpact = physics.consumeLandingIntensity();
      if (landImpact > 0) {
        audio.playJumpLand(landImpact);
      }

      tickPos.set(physics.currPose.px, physics.currPose.py, physics.currPose.pz);

      const telem = physics.getTelemetry();
      if (telem.grounded && tickPos.y >= -0.35) {
        lastSafePos.copy(tickPos);
      }

      // Fall-off detection: respawn cleanly back on track after a short delay (or reset on closed tracks)
      const fallY = track.fallResetY ?? -8;
      if (tickPos.y < fallY) {
        if (track.getRespawnPoint) {
          respawnTarget = track.getRespawnPoint(lastSafePos, tickPos);
          respawnRemainingSec = track.respawnDelaySec ?? 0.7;
          respawnActive = true;
          skidMarks.endAll();
          wasBraking = false;
          playerRig.root.visible = false;
          showToast('OFF TRACK — RESPAWNING...', Math.round(respawnRemainingSec * 1000) + 250);
          if (lapTracker.lapStarted) {
            ghostRecorder.recordTick(physics.currPose);
          }
          accumulator -= FIXED_DT;
          continue;
        }
        resetCar(true);
        accumulator -= FIXED_DT;
        continue;
      }

      const wasStarted = lapTracker.lapStarted;
      const lapUpdate = lapTracker.update(simTick, tickPos);
      const completed = lapUpdate.completed;

      if (lapUpdate.missedCheckpointNumber !== null) {
        audio.playOneShot('countdown-pip', { gainScale: 0.72, pitchScale: 0.62 });
      } else if (lapUpdate.missedCleared) {
        audio.playOneShot('countdown-pip', { gainScale: 0.55, pitchScale: 1.35 });
        showToast('Checkpoint Cleared!', 1400);
      }
      updateCheckpointHud();

      if (!wasStarted && lapTracker.lapStarted) {
        ghostRecorder.reset();
        ghostRecorder.recordTick(physics.currPose);
      } else if (lapTracker.lapStarted) {
        if (completed) {
          ghostRecorder.recordTick(physics.currPose);
          const rec = ghostRecorder.finalize(
            completed.lapNumber,
            completed.lapTimeSec,
            ghostColorCursor++,
            activeCarDef.id,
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

      if (telem.braking && !wasBraking && telem.grounded && telem.speed > 5.5) {
        audio.playBrake();
      }
      wasBraking = telem.braking;

      const stepSimTime = (simTick - 1) * FIXED_DT;
      const stepDt = Math.max(0, stepSimTime - lastSkidSimTime);
      lastSkidSimTime = stepSimTime;
      const prev = physics.prevPose;
      skidPosePos.set(prev.px, prev.py, prev.pz);
      skidPoseQuat.set(prev.qx, prev.qy, prev.qz, prev.qw);
      updateSkidMarksForPose(
        skidPosePos,
        skidPoseQuat,
        telem.grounded,
        telem.drifting,
        telem.speed,
        telem.lateralSpeed,
        stepDt,
      );

      accumulator -= FIXED_DT;
    }

    const alpha = accumulator / FIXED_DT;
    const lapElapsedSec = lapTracker.getLapElapsedSec(simTick, alpha);
    ghostPlayer.update(lapElapsedSec);

    if (respawnActive && respawnTarget) {
      checkpointGuide.update(
        frameDt,
        lapTracker.missedCheckpoint ? lapTracker.activeCheckpointGate : null,
        respawnTarget.position,
      );
      respawnForward.set(-Math.sin(respawnTarget.headingYaw), 0, -Math.cos(respawnTarget.headingYaw));
      dynamicCamera.update(
        frameDt,
        respawnTarget.position,
        zeroVec,
        respawnForward,
        physicsParams.maxSpeed,
        cameraParams,
      );
      audio.updateCarLoops(frameDt, {
        speedRatio: 0,
        throttle: 0,
        grounded: false,
        drifting: false,
        lateralSpeed: 0,
      });
      skidMarks.commitGpuUpdates();
      hudTime.textContent = formatLapTime(lapElapsedSec);
      hudSpeed.textContent = '0';
      hudSpeedBar.style.width = '0%';
      hudAirborne.hidden = true;
      hudDrift.hidden = true;
      hudOffTrack.hidden = true;
      renderer.render(trackScene, dynamicCamera.camera);
      return;
    }

    const anim = physics.getInterpolatedPose(alpha, interpPos, interpQuat);
    playerRig.root.position.copy(interpPos);
    playerRig.root.quaternion.copy(interpQuat);
    playerRig.setWheelAnimation(anim.steerAngle, anim.wheelSpin);

    const telemetry = physics.getTelemetry();
    const renderSimTime = (simTick - 1 + alpha) * FIXED_DT;
    const renderDt = Math.max(0, renderSimTime - lastSkidSimTime);
    lastSkidSimTime = Math.max(lastSkidSimTime, renderSimTime);
    updateSkidMarksForPose(
      interpPos,
      interpQuat,
      telemetry.grounded,
      telemetry.drifting,
      telemetry.speed,
      telemetry.lateralSpeed,
      renderDt,
    );
    skidMarks.commitGpuUpdates();
    const targetRoll = THREE.MathUtils.clamp(-telemetry.lateralSpeed * 0.015, -0.14, 0.14);
    const targetPitch = THREE.MathUtils.clamp(
      (input.throttle - input.brake) * -0.045,
      -0.06,
      0.06,
    );
    playerRig.setVisualPitchRoll(targetPitch, targetRoll);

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

    audio.updateCarLoops(frameDt, {
      speedRatio: telemetry.speed / Math.max(1, physicsParams.maxSpeed),
      throttle: input.throttle,
      grounded: telemetry.grounded,
      drifting: telemetry.drifting,
      lateralSpeed: telemetry.lateralSpeed,
    });

    physicsDebug.update(physics, interpPos);
    checkpointGuide.update(
      frameDt,
      lapTracker.missedCheckpoint ? lapTracker.activeCheckpointGate : null,
      interpPos,
    );

    hudTime.textContent = formatLapTime(lapElapsedSec);
    const kmh = Math.round(telemetry.speed * 3.6);
    hudSpeed.textContent = String(kmh);
    hudSpeedBar.style.width = `${Math.min(100, (telemetry.speed / physicsParams.maxSpeed) * 100)}%`;
    hudAirborne.hidden = telemetry.grounded || interpPos.y < 0.7;
    hudDrift.hidden = !telemetry.drifting;
    hudOffTrack.hidden = !telemetry.grounded || telemetry.offTrack < 0.15;

    renderer.render(trackScene, dynamicCamera.camera);
  };

  requestAnimationFrame(frame);

  window.addEventListener('beforeunload', () => {
    clearCountdown();
    checkpointGuide.dispose();
    skidMarks.dispose();
    audio.dispose();
    touchControls.dispose();
    inputManager.dispose();
    canvas.removeEventListener('pointerdown', handleCanvasSwipeDown);
    canvas.removeEventListener('pointerup', handleCanvasSwipeUp);
    canvas.removeEventListener('pointercancel', handleCanvasSwipeCancel);
    window.removeEventListener('keydown', handleMenuKeyDown);
    window.removeEventListener('resize', handleViewportResize);
    window.removeEventListener('orientationchange', handleViewportResize);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Mini Racer:', err);
});
