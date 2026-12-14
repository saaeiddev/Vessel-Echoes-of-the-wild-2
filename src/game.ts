import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import { AudioSystem } from './audio';
import { BODY_CONFIGS, EchoVisual, HostEntity } from './bodies';
import {
  BirdController,
  CarController,
  createDefaultTelemetry,
  DroneController,
  MotorcycleController,
  type VesselControlInput,
} from './controllers';
import { createValleyEnvironmentMap } from './graphics';
import {
  ALL_BODY_SPECIES,
  clearSave,
  createDefaultSave,
  DEFAULT_POSITIONS,
  DEFAULT_SETTINGS,
  loadSave,
  loadSettings,
  registerAutoSave,
  saveSettings,
  setTouchGamepadControls,
  writeSave,
} from './platform';
import type {
  BodySpecies,
  GameHandle,
  GameScreen,
  GameSettings,
  HostSpecies,
  MissionStage,
  SaveData,
  VesselTelemetry,
} from './types';
import { GameUI } from './ui';
import { ForgottenValleyWorld } from './world';

// Enable BVH-accelerated raycasting globally for fast camera collision checks
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const HOST_SPECIES_LIST: readonly HostSpecies[] = [
  'fox',
  'human',
  'stoneback',
  'car',
  'motorcycle',
  'drone',
  'bird',
] as const;

interface PossessionTransition {
  active: boolean;
  fromPos: THREE.Vector3;
  toHost: HostEntity | null; // null = exiting to Echo
  targetPos: THREE.Vector3;
  progress: number;
  duration: number;
}

export class VesselGame {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private readonly sunOffset = new THREE.Vector3(38, 34, 26);
  private timer = new THREE.Timer();

  private world: ForgottenValleyWorld;
  private echoVisual: EchoVisual;
  private hosts: Record<HostSpecies, HostEntity>;
  private hostList: HostEntity[];

  // Dedicated movement & physics controllers (no shared generic controller!)
  private carCtrl = new CarController();
  private motoCtrl = new MotorcycleController();
  private droneCtrl = new DroneController();
  private birdCtrl = new BirdController();
  private telemetry: VesselTelemetry = createDefaultTelemetry();

  private audio: AudioSystem;
  private ui: GameUI;
  private settings: GameSettings = { ...DEFAULT_SETTINGS };
  private cachedSave: SaveData | null = null;
  private unsubscribeAutoSave: () => void = () => {};

  // Core game state
  private screen: GameScreen = 'title';
  private stage: MissionStage = 1;
  private activeBody: BodySpecies = 'echo';
  private foxPassedTunnel = false;
  private elapsedTime = 0;
  private possessionsCount = 0;

  // Active Echo physical position & velocity (when in spiritual form)
  private echoPos = new THREE.Vector3(
    DEFAULT_POSITIONS.echo.x,
    DEFAULT_POSITIONS.echo.y,
    DEFAULT_POSITIONS.echo.z
  );
  private echoVel = new THREE.Vector3();
  private echoYaw = 0;

  // Ability & FX state
  private abilityCooldowns: Record<BodySpecies, number> = {
    echo: 0,
    fox: 0,
    human: 0,
    stoneback: 0,
    car: 0,
    motorcycle: 0,
    drone: 0,
    bird: 0,
  };
  private scentTimer = 0;
  private visionTimer = 0; // Aerial Vision (Drone) / Eagle Vision (Bird)
  private foxDashTimer = 0;
  private foxDashDir = new THREE.Vector3();
  private stepTimer = 0;
  private flapQueued = false;

  // Possession targeting & transition
  private targetedHost: HostEntity | null = null;
  private transition: PossessionTransition = {
    active: false,
    fromPos: new THREE.Vector3(),
    toHost: null,
    targetPos: new THREE.Vector3(),
    progress: 0,
    duration: 0.62,
  };

  // Camera state
  private camYaw = 0;
  private camPitch = 0.24;
  private camZoomFactor = 1.0;
  private curCamDist = 4.8;
  private curCamHeight = 1.5;
  private curCamFov = 60;
  private camFocusPos = new THREE.Vector3(0, 2, 42);
  private camShake = 0;
  private cameraRaycaster = new THREE.Raycaster();
  private menuOrbitAngle = 0;
  private cinematicTimer = 0;

  // Input state
  private keys = new Set<string>();
  private pointerLocked = false;
  private mouseDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private prevGamepadButtons: boolean[] = [];

  // Reusable math vectors
  private tmpForward = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpMove = new THREE.Vector3();
  private tmpCamTarget = new THREE.Vector3();
  private tmpCamDesired = new THREE.Vector3();
  private tmpRayDir = new THREE.Vector3();

  private assetsReady = false;
  private rafId = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // Renderer with ACESFilmicToneMapping and crisp soft PCF shadows
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    // Scene & Sunlit Golden-Morning Valley Atmosphere (fog matches sky dome horizon haze)
    this.scene = new THREE.Scene();
    const fogColor = new THREE.Color(0xc5e0d4);
    const fogDensity = 0.0066;
    this.scene.background = fogColor;
    this.scene.fog = new THREE.FogExp2(fogColor.getHex(), fogDensity);
    this.scene.environment = createValleyEnvironmentMap(this.renderer, this.sunOffset.clone().normalize());
    this.scene.environmentIntensity = 0.85;

    // Camera
    this.camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.15, 280);

    // Physical-unit Lights: Sky-blue / Mossy-ground Hemisphere + Warm Golden-Hour Directional Sun
    const hemi = new THREE.HemisphereLight(0x9ad8ff, 0x335834, 1.38);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffe7b8, 3.15);
    this.sunLight.position.copy(this.sunOffset);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 140;
    const d = 34;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.03;
    this.sunLight.shadow.radius = 2.5;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Lightweight Post-Processing: RenderPass -> Half-Res Subtle Ethereal Bloom -> ACES OutputPass
    const initW = Math.max(1, window.innerWidth);
    const initH = Math.max(1, window.innerHeight);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.ceil(initW * 0.5)), Math.max(1, Math.ceil(initH * 0.5))),
      0.34, // subtle ethereal bloom strength
      0.45, // soft glow radius
      0.88  // high threshold so only luminous Echo/crystals/lights/rings bloom
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // World & All 7 Possessable Entities
    this.world = new ForgottenValleyWorld(this.scene, this.sunOffset.clone().normalize(), fogColor, fogDensity);
    this.echoVisual = new EchoVisual(this.scene);

    const groundPos = (s: HostSpecies) => {
      const p = DEFAULT_POSITIONS[s];
      return new THREE.Vector3(p.x, this.world.getTerrainHeight(p.x, p.z), p.z);
    };

    const droneSpawn = this.world.dronePadPos.clone();
    const birdSpawn = this.world.birdPerchPos.clone();

    this.hosts = {
      fox: new HostEntity('fox', groundPos('fox')),
      human: new HostEntity('human', groundPos('human')),
      stoneback: new HostEntity('stoneback', groundPos('stoneback')),
      car: new HostEntity('car', groundPos('car')),
      motorcycle: new HostEntity('motorcycle', groundPos('motorcycle')),
      drone: new HostEntity('drone', droneSpawn),
      bird: new HostEntity('bird', birdSpawn),
    };
    // Orient parked vehicles naturally toward the valley clearing
    this.hosts.car.yaw = -0.45;
    this.hosts.motorcycle.yaw = 0.55;
    this.hosts.bird.yaw = 0.6;

    this.hostList = HOST_SPECIES_LIST.map((s) => this.hosts[s]);
    for (const h of this.hostList) {
      this.scene.add(h.root);
    }

    this.echoPos.y = this.world.getTerrainHeight(this.echoPos.x, this.echoPos.z) + 1.45;
    this.echoVisual.snapTrail(this.echoPos);

    // Audio & UI
    this.audio = new AudioSystem(this.settings);
    this.ui = new GameUI(this.settings, {
      onNewGame: () => {
        this.audio.unlock();
        this.audio.play('ui_click', 0.7);
        this.startNewGame();
      },
      onContinue: () => {
        this.audio.unlock();
        this.audio.play('ui_click', 0.7);
        this.continueGame();
      },
      onResume: () => {
        this.audio.play('ui_click', 0.7);
        this.resumeGame();
      },
      onRestart: () => {
        this.audio.unlock();
        this.audio.play('ui_click', 0.7);
        this.startNewGame();
      },
      onMainMenu: () => {
        this.audio.play('ui_click', 0.7);
        this.returnToTitle();
      },
      onPauseClick: () => {
        if (this.screen === 'playing') this.pauseGame();
        else if (this.screen === 'paused') this.resumeGame();
      },
      onMuteToggle: () => {
        this.audio.unlock();
        this.settings.muted = !this.settings.muted;
        this.audio.applySettings(this.settings);
        this.ui.syncSettingsInputs(this.settings);
        void saveSettings(this.settings);
      },
      onSettingsChange: (s) => {
        this.settings = s;
        this.audio.applySettings(s);
        this.ui.syncSettingsInputs(s);
        void saveSettings(s);
      },
    });

    this.bindInputEvents();
    this.handleResize();
    this.registerWindowHandle();
    void this.initAsync();
  }

  private async initAsync(): Promise<void> {
    const [loadedSettings, loadedSave] = await Promise.all([loadSettings(), loadSave()]);
    this.settings = loadedSettings;
    this.audio.applySettings(this.settings);
    this.ui.syncSettingsInputs(this.settings);

    if (loadedSave && loadedSave.stage >= 1 && loadedSave.stage <= 4) {
      this.cachedSave = loadedSave;
      this.ui.setHasSave(true);
    }

    // Load all environment & 7 vessel .glb models in parallel
    const loader = new GLTFLoader();
    await Promise.all([
      this.world.loadEnvironmentModels(loader),
      ...this.hostList.map((h) => h.loadModel(loader)),
    ]);
    this.assetsReady = true;

    this.unsubscribeAutoSave = registerAutoSave(() =>
      this.screen === 'playing' ? this.buildSaveData() : null
    );
  }

  public startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      this.timer.update(now);
      const dt = Math.min(0.05, Math.max(0.001, this.timer.getDelta()));
      this.step(dt);
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public handleResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private bindInputEvents(): void {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (code === 'Escape') {
        if (this.screen === 'playing') {
          this.pauseGame();
        } else if (this.screen === 'paused') {
          this.resumeGame();
        }
        return;
      }

      if (this.screen !== 'playing') return;
      this.audio.unlock();

      if (!this.keys.has(code)) {
        if (code === 'KeyE') this.triggerPossess();
        else if (code === 'KeyQ') this.triggerExit();
        else if (code === 'KeyF') this.triggerAbility();
        else if (code === 'Space') {
          if (this.activeBody === 'bird') {
            this.flapQueued = true;
          } else {
            this.triggerJump();
          }
        }
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    // Pointer lock & mouse drag look
    this.canvas.addEventListener('mousedown', (e) => {
      if (this.screen !== 'playing') return;
      this.audio.unlock();
      if (e.button === 0 && !this.pointerLocked) {
        this.mouseDragging = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        if (typeof this.canvas.requestPointerLock === 'function') {
          try {
            const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {
            // Drag fallback works seamlessly
          }
        }
      }
    });

    window.addEventListener('mouseup', () => {
      this.mouseDragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (this.screen !== 'playing') return;
      if (this.pointerLocked) {
        this.applyLookDelta(e.movementX, e.movementY);
      } else if (this.mouseDragging) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        this.applyLookDelta(dx, dy);
      }
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (this.screen !== 'playing') return;
        if (this.activeBody === 'drone') {
          // Drone optical camera zoom!
          this.droneCtrl.adjustZoom(-e.deltaY * 0.0018);
        } else {
          this.camZoomFactor = Math.max(0.65, Math.min(1.55, this.camZoomFactor + e.deltaY * 0.0008));
        }
      },
      { passive: true }
    );

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseDragging = false;
    });
  }

  private applyLookDelta(dx: number, dy: number): void {
    const sens = 0.0024 * this.settings.sensitivity;
    const invert = this.settings.invertY ? -1 : 1;
    this.camYaw -= dx * sens;
    this.camPitch = Math.max(-0.55, Math.min(1.15, this.camPitch + dy * sens * invert));
  }

  private pollHardwareGamepad(dt: number): { moveX: number; moveZ: number; sprint: boolean; ascend: boolean; descend: boolean } {
    let moveX = 0;
    let moveZ = 0;
    let sprint = false;
    let ascend = false;
    let descend = false;
    if (!navigator.getGamepads) return { moveX, moveZ, sprint, ascend, descend };
    const pads = navigator.getGamepads();
    const gp = pads && pads[0];
    if (!gp) return { moveX, moveZ, sprint, ascend, descend };

    const dead = (v: number) => (Math.abs(v) > 0.16 ? v : 0);
    moveX = dead(gp.axes[0] || 0);
    moveZ = dead(gp.axes[1] || 0);
    const lookX = dead(gp.axes[2] || 0);
    const lookY = dead(gp.axes[3] || 0);
    if (lookX !== 0 || lookY !== 0) {
      this.applyLookDelta(lookX * dt * 620, lookY * dt * 420);
    }

    const pressed = (idx: number) => Boolean(gp.buttons[idx]?.pressed);
    const justPressed = (idx: number) => pressed(idx) && !this.prevGamepadButtons[idx];

    sprint = pressed(4) || pressed(10);
    ascend = pressed(0);
    descend = pressed(6);
    if (justPressed(0)) {
      if (this.activeBody === 'bird') this.flapQueued = true;
      else this.triggerJump();
    }
    if (justPressed(1)) this.triggerExit();
    if (justPressed(2)) this.triggerAbility();
    if (justPressed(3) || justPressed(5)) this.triggerPossess();
    if (justPressed(9)) {
      if (this.screen === 'playing') this.pauseGame();
      else if (this.screen === 'paused') this.resumeGame();
    }

    this.prevGamepadButtons = gp.buttons.map((b) => Boolean(b.pressed));
    return { moveX, moveZ, sprint, ascend, descend };
  }

  public startNewGame(): void {
    void clearSave();
    this.cachedSave = null;
    this.ui.setHasSave(false);
    this.applySaveState(createDefaultSave());
    this.enterGameplay();
    this.ui.showToast('The Echo awakens in The Forgotten Valley.', 3.4);
  }

  public continueGame(): void {
    if (!this.cachedSave) {
      this.startNewGame();
      return;
    }
    this.applySaveState(this.cachedSave);
    this.enterGameplay();
    this.ui.showToast('Consciousness restored.', 2.4);
  }

  private applySaveState(data: SaveData): void {
    this.stage = data.stage;
    this.activeBody = data.activeBody;
    this.foxPassedTunnel = data.foxPassedTunnel;
    this.elapsedTime = data.elapsedTime;
    this.possessionsCount = data.possessionsCount;
    this.scentTimer = 0;
    this.visionTimer = 0;
    this.foxDashTimer = 0;
    this.flapQueued = false;
    this.transition.active = false;
    this.keys.clear();

    this.carCtrl.reset();
    this.motoCtrl.reset();
    this.droneCtrl.reset();
    this.birdCtrl.reset(true);
    this.telemetry = createDefaultTelemetry();

    this.world.resetWorldState(data.gateOpen, data.wallShattered);

    this.echoPos.set(
      data.positions.echo.x,
      this.world.getTerrainHeight(data.positions.echo.x, data.positions.echo.z) + 1.45,
      data.positions.echo.z
    );
    this.echoVel.set(0, 0, 0);
    this.echoYaw = 0;
    this.echoVisual.snapTrail(this.echoPos);

    for (const species of HOST_SPECIES_LIST) {
      const h = this.hosts[species];
      const p = data.positions[species];
      const groundY = this.world.getTerrainHeight(p.x, p.z);
      if (species === 'bird') {
        const y = Math.max(groundY, p.y > groundY + 0.5 ? p.y : this.world.birdPerchPos.y);
        h.position.set(p.x, y, p.z);
        h.yaw = 0.6;
      } else if (species === 'drone') {
        const y = Math.max(groundY + 0.18, p.y);
        h.position.set(p.x, y, p.z);
        h.yaw = 0;
      } else {
        h.position.set(p.x, groundY, p.z);
        h.yaw = species === 'car' ? -0.45 : species === 'motorcycle' ? 0.55 : 0;
      }
      h.velocity.set(0, 0, 0);
      h.isPossessed = this.activeBody === species;
      h.setHome(h.position);
      h.root.position.copy(h.position);
    }

    this.echoVisual.setVisible(this.activeBody === 'echo');
    this.camYaw = 0;
    this.camPitch = 0.24;
    this.camZoomFactor = 1.0;

    const cfg = BODY_CONFIGS[this.activeBody];
    this.curCamDist = cfg.cameraDistance;
    this.curCamHeight = cfg.cameraHeight;
    this.curCamFov = cfg.cameraFov;
    this.camFocusPos.copy(this.getActivePosition());

    this.ui.updateBody(this.activeBody);
    this.ui.updateStage(this.stage);
    this.ui.updateAura(this.activeBody, false, false);
  }

  private enterGameplay(): void {
    this.screen = 'playing';
    this.ui.setScreen('playing');
    setTouchGamepadControls(true, (dx, dy) => this.applyLookDelta(dx * 1.4, dy * 1.4));
    this.syncWindowState();
  }

  public pauseGame(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.keys.clear();
    this.audio.updateVesselLoops(this.activeBody, this.telemetry, false);
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.ui.setScreen('paused');
    setTouchGamepadControls(false);
    this.syncWindowState();
  }

  public resumeGame(): void {
    if (this.screen !== 'paused') return;
    this.screen = 'playing';
    this.ui.setScreen('playing');
    setTouchGamepadControls(true, (dx, dy) => this.applyLookDelta(dx * 1.4, dy * 1.4));
    this.syncWindowState();
  }

  public returnToTitle(): void {
    this.screen = 'title';
    this.keys.clear();
    this.audio.stopVesselLoops();
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.ui.setScreen('title');
    this.ui.updateAura('human', false, false);
    setTouchGamepadControls(false);
    this.syncWindowState();
  }

  private buildSaveData(): SaveData {
    const posRecord = {
      echo: { x: this.echoPos.x, y: this.echoPos.y, z: this.echoPos.z },
    } as SaveData['positions'];
    for (const s of HOST_SPECIES_LIST) {
      const p = this.hosts[s].position;
      posRecord[s] = { x: p.x, y: p.y, z: p.z };
    }
    return {
      schemaVersion: 2,
      stage: this.stage,
      activeBody: this.activeBody,
      gateOpen: this.world.gateOpen,
      wallShattered: this.world.wallShattered,
      foxPassedTunnel: this.foxPassedTunnel,
      elapsedTime: this.elapsedTime,
      possessionsCount: this.possessionsCount,
      positions: posRecord,
    };
  }

  private saveCheckpoint(): void {
    const snap = this.buildSaveData();
    this.cachedSave = snap;
    this.ui.setHasSave(true);
    void writeSave(snap);
  }

  private getActivePosition(): THREE.Vector3 {
    if (this.activeBody === 'echo') return this.echoPos;
    return this.hosts[this.activeBody].position;
  }

  private getActiveHost(): HostEntity | null {
    if (this.activeBody === 'echo') return null;
    return this.hosts[this.activeBody];
  }

  // ---------------------------------------------------------
  // POSSESSION SYSTEM (E = Possess any of 7 vessels, Q = Safe Exit)
  // ---------------------------------------------------------
  public triggerPossess(): boolean {
    if (this.screen !== 'playing' || this.transition.active) return false;
    if (!this.targetedHost) return false;

    const target = this.targetedHost;
    const fromPos = this.getActivePosition().clone();
    const curHost = this.getActiveHost();

    if (curHost) {
      fromPos.y += curHost.config.height * 0.7;
      curHost.isPossessed = false;
      curHost.setHome(curHost.position);
      curHost.triggerEyeGlow(0.8);
    }

    // Trigger vessel-specific anticipation visual during spirit arrival
    if (target.species === 'car' || target.species === 'motorcycle') {
      target.triggerLightFlash(1.1);
    }
    target.triggerEyeGlow(1.4);

    this.echoVisual.setVisible(true);
    this.echoVisual.snapTrail(fromPos);
    this.transition = {
      active: true,
      fromPos,
      toHost: target,
      targetPos: target.position.clone().add(new THREE.Vector3(0, target.config.height * 0.65, 0)),
      progress: 0,
      duration: 0.58,
    };

    this.audio.play('possess', 0.9);
    this.possessionsCount++;
    return true;
  }

  /**
   * Computes a guaranteed safe unobstructed exit position for The Echo near a vessel,
   * preventing spawning inside cliffs, trees, walls, or beneath terrain.
   */
  private findSafeExitPosition(host: HostEntity): THREE.Vector3 {
    const clearDist = host.config.radius + 1.45;
    const angles = [
      this.camYaw,
      this.camYaw + Math.PI * 0.5,
      this.camYaw - Math.PI * 0.5,
      this.camYaw + Math.PI,
      this.camYaw + Math.PI * 0.25,
      this.camYaw - Math.PI * 0.25,
    ];

    for (const a of angles) {
      const cand = new THREE.Vector3(
        host.position.x + Math.sin(a) * clearDist,
        host.position.y,
        host.position.z + Math.cos(a) * clearDist
      );
      const groundY = Math.max(-0.35, this.world.getTerrainHeight(cand.x, cand.z));
      const isAerial = host.species === 'drone' || host.species === 'bird';
      cand.y = isAerial ? Math.max(groundY + 1.45, host.position.y + 0.5) : groundY + 1.45;
      const blocked = this.world.resolveCollision(
        cand,
        BODY_CONFIGS.echo.radius,
        BODY_CONFIGS.echo.height,
        true,
        true,
        false,
        isAerial
      );
      if (!blocked) {
        return cand;
      }
    }

    // Fallback directly above the vessel safely above terrain
    const fallback = host.position.clone();
    const gY = Math.max(-0.35, this.world.getTerrainHeight(fallback.x, fallback.z));
    fallback.y = Math.max(gY + 1.6, host.position.y + host.config.height + 0.8);
    this.world.resolveCollision(fallback, BODY_CONFIGS.echo.radius, BODY_CONFIGS.echo.height, true, true);
    return fallback;
  }

  public triggerExit(): boolean {
    if (this.screen !== 'playing' || this.transition.active) return false;
    const curHost = this.getActiveHost();
    if (!curHost) return false;

    const fromPos = curHost.position.clone().add(new THREE.Vector3(0, curHost.config.height * 0.75, 0));
    const dest = this.findSafeExitPosition(curHost);

    curHost.isPossessed = false;
    curHost.setHome(curHost.position);
    curHost.triggerEyeGlow(0.9);
    if (curHost.species === 'fox' || curHost.species === 'human' || curHost.species === 'stoneback') {
      curHost.velocity.set(0, 0, 0);
    }

    this.echoVisual.setVisible(true);
    this.echoVisual.snapTrail(fromPos);
    this.transition = {
      active: true,
      fromPos,
      toHost: null,
      targetPos: dest,
      progress: 0,
      duration: 0.42,
    };

    this.scentTimer = 0;
    this.visionTimer = 0;
    this.droneCtrl.zoomLevel = 1.0;
    this.audio.play('exit', 0.85);
    return true;
  }

  private completeTransition(): void {
    const t = this.transition;
    t.active = false;

    if (t.toHost) {
      this.activeBody = t.toHost.species;
      t.toHost.isPossessed = true;
      t.toHost.triggerEyeGlow(2.4);
      this.echoVisual.setVisible(false);

      // Tailored vessel entry behavior & audio
      if (t.toHost.species === 'car') {
        t.toHost.triggerLightFlash(1.1);
        this.audio.play('car_start', 0.85);
        this.camYaw = t.toHost.yaw;
        this.ui.showToast('Valley Rover engaged — WASD drive, Space handbrake, Shift boost.', 3.2);
      } else if (t.toHost.species === 'motorcycle') {
        t.toHost.triggerLightFlash(1.1);
        this.audio.play('moto_start', 0.85);
        this.camYaw = t.toHost.yaw;
        this.ui.showToast('Trail Scrambler engaged — WASD ride, A/D lean, Shift boost.', 3.2);
      } else if (t.toHost.species === 'drone') {
        this.audio.play('drone_start', 0.8);
        this.droneCtrl.triggerTakeoff();
        this.ui.showToast('Survey Quadcopter active — WASD fly, Space/Ctrl altitude, F Aerial Vision.', 3.4);
      } else if (t.toHost.species === 'bird') {
        this.audio.play('bird_call', 0.78);
        this.audio.play('bird_flap', 0.7);
        this.camYaw = t.toHost.yaw;
        if (this.birdCtrl.flightMode === 'PERCHED') {
          this.birdCtrl.triggerTakeoff(t.toHost.position, t.toHost.velocity, t.toHost.yaw);
        }
        this.ui.showToast('Golden Falcon soaring — Space flap, Ctrl dive, A/D bank, F Eagle Vision.', 3.4);
      } else {
        this.ui.showToast(`Possessed ${t.toHost.config.name}`, 2.2);
      }

      // Preserve original First Awakening mission guidance
      if (t.toHost.species === 'fox' && this.stage === 1) {
        this.ui.showToast('Press [F] for Scent Vision & Dash to find the rocky burrow!', 3.6);
      } else if (t.toHost.species === 'human' && this.stage <= 2) {
        this.stage = 2;
        this.ui.updateStage(2);
        this.ui.showToast('Approach the glowing Ancient Rune Pedestal and press [F].', 3.4);
      } else if (t.toHost.species === 'stoneback' && this.stage <= 3) {
        this.stage = 3;
        this.ui.updateStage(3);
        this.ui.showToast('Face the Cracked Stone Wall and press [F] to shatter it!', 3.4);
      }
    } else {
      this.activeBody = 'echo';
      this.echoPos.copy(t.targetPos);
      this.echoVel.set(0, 0, 0);
      this.echoVisual.setVisible(true);
    }

    this.ui.updateBody(this.activeBody);
    this.ui.updateAura(this.activeBody, this.scentTimer > 0, this.visionTimer > 0);
    this.saveCheckpoint();
  }

  // ---------------------------------------------------------
  // UNIQUE BODY ABILITIES (F) & JUMP (Space)
  // ---------------------------------------------------------
  private triggerJump(): void {
    if (this.transition.active) return;
    if (this.activeBody === 'car' || this.activeBody === 'motorcycle' || this.activeBody === 'drone' || this.activeBody === 'bird') {
      return; // Handbrake / Ascend / Flap handled by dedicated controllers
    }
    const cfg = BODY_CONFIGS[this.activeBody];
    if (this.activeBody === 'echo') {
      this.echoVel.y = cfg.jumpVelocity;
      return;
    }
    const host = this.getActiveHost();
    if (host && host.grounded) {
      host.velocity.y = cfg.jumpVelocity;
      host.grounded = false;
    }
  }

  public triggerAbility(): boolean {
    if (this.screen !== 'playing' || this.transition.active) return false;
    const body = this.activeBody;
    const cfg = BODY_CONFIGS[body];
    if (this.abilityCooldowns[body] > 0) return false;

    const pos = this.getActivePosition();

    // Check Stage 4 Sanctuary Awakening first (any vessel can awaken it once wall is shattered!)
    const distSanctuary = Math.hypot(
      pos.x - this.world.sanctuaryPos.x,
      pos.z - this.world.sanctuaryPos.z
    );
    if (distSanctuary < 6.2 && this.world.wallShattered) {
      this.startAwakeningCinematic();
      return true;
    }

    this.abilityCooldowns[body] = cfg.abilityCooldown;

    if (body === 'echo') {
      this.audio.play('possess', 0.45, 1.35);
      this.world.triggerShockwave(pos);
      this.visionTimer = 4.5;
      this.ui.showToast('Spirit Pulse — Nearby living & mechanical vessels illuminated.', 2.8);
      return true;
    }

    if (body === 'fox') {
      const fox = this.hosts.fox;
      fox.triggerAbilityAnim(0.6);
      this.scentTimer = 9.0;
      this.foxDashTimer = 0.28;
      this.foxDashDir.set(-Math.sin(fox.yaw), 0, -Math.cos(fox.yaw)).normalize();
      this.audio.play('fox_ability', 0.85);
      this.ui.updateAura('fox', true, false);

      const distPed = Math.hypot(
        fox.position.x - this.world.runePedestalPos.x,
        fox.position.z - this.world.runePedestalPos.z
      );
      if (distPed < 4.5 && !this.world.gateOpen) {
        this.ui.showToast('Only human hands can activate this ancient mechanism! Press [E] on the Scout.', 3.4);
      } else {
        this.ui.showToast('Scent-Tracking Vision active — Follow the glowing trail!', 2.8);
      }
      return true;
    }

    if (body === 'human') {
      const human = this.hosts.human;
      human.triggerAbilityAnim(0.75);
      const distPed = Math.hypot(
        human.position.x - this.world.runePedestalPos.x,
        human.position.z - this.world.runePedestalPos.z
      );
      if (distPed < 5.0 && !this.world.gateOpen) {
        this.world.openGate();
        this.audio.play('rune_gate', 0.95);
        this.camShake = 0.35;
        this.stage = 3;
        this.ui.updateStage(3);
        this.ui.showToast('Ancient Mechanism Activated — The Sealed Stone Gate rises!', 3.6);
        this.saveCheckpoint();
      } else {
        this.audio.play('possess', 0.4, 1.2);
        this.ui.showToast('Move closer to an ancient rune pedestal or mechanism to activate it.', 2.5);
      }
      return true;
    }

    if (body === 'stoneback') {
      const sb = this.hosts.stoneback;
      sb.triggerAbilityAnim(0.85);
      this.audio.play('smash', 0.95);
      this.world.triggerShockwave(sb.position);
      this.camShake = 0.65;

      const distWall = Math.hypot(
        sb.position.x - this.world.crackedWallPos.x,
        sb.position.z - this.world.crackedWallPos.z
      );
      if (distWall < 7.2 && !this.world.wallShattered) {
        this.world.shatterCrackedWall();
        this.stage = 4;
        this.ui.updateStage(4);
        this.ui.showToast('The Cracked Stone Wall shatters! The Sanctuary of Echoes lies ahead.', 3.8);
        this.saveCheckpoint();
      } else {
        const db = Math.hypot(
          sb.position.x - this.world.boulderPos.x,
          sb.position.z - this.world.boulderPos.z
        );
        if (db < 4.5) {
          const pushX = this.world.boulderPos.x - sb.position.x;
          const pushZ = this.world.boulderPos.z - sb.position.z;
          const len = Math.max(0.01, Math.hypot(pushX, pushZ));
          this.world.boulderPos.x += (pushX / len) * 2.2;
          this.world.boulderPos.z += (pushZ / len) * 2.2;
          this.world.boulderPos.y =
            this.world.getTerrainHeight(this.world.boulderPos.x, this.world.boulderPos.z) + 1.05;
          this.world.boulderMesh.position.copy(this.world.boulderPos);
        }
        this.ui.showToast('Seismic Smash!', 1.5);
      }
      return true;
    }

    if (body === 'car') {
      this.hosts.car.triggerAbilityAnim(1.4);
      this.hosts.car.triggerLightFlash(1.4);
      this.carCtrl.forwardSpeed = Math.min(25.5, this.carCtrl.forwardSpeed + 6.5);
      this.audio.play('car_start', 0.55, 1.25);
      this.ui.showToast('High-Beam Pulse & Turbo Surge!', 1.8);
      return true;
    }

    if (body === 'motorcycle') {
      this.hosts.motorcycle.triggerAbilityAnim(1.2);
      this.hosts.motorcycle.triggerLightFlash(1.2);
      this.motoCtrl.forwardSpeed = Math.min(30.0, this.motoCtrl.forwardSpeed + 8.0);
      this.audio.play('moto_start', 0.6, 1.3);
      this.ui.showToast('Overdrive Surge!', 1.8);
      return true;
    }

    if (body === 'drone') {
      this.visionTimer = 11.0;
      this.audio.play('vision_scan', 0.85);
      this.world.triggerShockwave(pos);
      this.ui.updateAura('drone', false, true);
      this.ui.showToast('Aerial Vision active — Landmarks, paths & vessels highlighted.', 3.0);
      return true;
    }

    if (body === 'bird') {
      this.visionTimer = 11.0;
      this.audio.play('bird_call', 0.78);
      this.audio.play('vision_scan', 0.65, 1.15);
      this.ui.updateAura('bird', false, true);
      this.ui.showToast('Eagle Vision active — Distant landmarks & vessels revealed.', 3.0);
      return true;
    }

    return false;
  }

  private startAwakeningCinematic(): void {
    this.screen = 'cinematic';
    this.stage = 5;
    this.cinematicTimer = 0;
    this.keys.clear();
    this.audio.stopVesselLoops();
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.ui.setScreen('cinematic');
    setTouchGamepadControls(false);
    this.audio.play('awakening', 1.0);
    void clearSave();
    this.cachedSave = null;
    this.ui.setHasSave(false);
    this.syncWindowState();
  }

  // ---------------------------------------------------------
  // SIMULATION STEP
  // ---------------------------------------------------------
  public step(dt: number): void {
    const visionActive = this.visionTimer > 0;
    this.world.update(dt, this.scentTimer > 0, visionActive);

    // Title screen live 3D camera orbit around The Echo in the sunlit forest
    if (this.screen === 'title') {
      this.menuOrbitAngle += dt * 0.22;
      this.echoVisual.setVisible(true);
      this.echoVisual.update(dt, this.echoPos, 1.1);
      this.updateAllHostsAIAndAnim(dt);
      const r = 8.4;
      const orbitA = Math.sin(this.menuOrbitAngle) * 0.42;
      this.camera.position.set(
        this.echoPos.x + Math.sin(orbitA) * r,
        this.echoPos.y + 1.85,
        this.echoPos.z + Math.cos(orbitA) * r
      );
      this.camera.lookAt(this.echoPos.x + 0.6, this.echoPos.y + 0.45, this.echoPos.z - 8.5);
      this.updateSunShadowFocus(this.echoPos);
      return;
    }

    // Stage 4 Supernatural Awakening Cinematic
    if (this.screen === 'cinematic') {
      this.cinematicTimer += dt;
      this.world.awakeningProgress = Math.min(1, this.cinematicTimer / 3.4);
      const sp = this.world.sanctuaryPos;
      const ang = this.cinematicTimer * 0.65;
      const dist = 12 + this.cinematicTimer * 1.4;
      const height = 4.2 + this.cinematicTimer * 2.1;
      this.camera.position.set(sp.x + Math.sin(ang) * dist, sp.y + height, sp.z + Math.cos(ang) * dist);
      this.camera.lookAt(sp.x, sp.y + 3.6, sp.z);
      this.echoVisual.setVisible(true);
      this.echoVisual.update(
        dt,
        new THREE.Vector3(sp.x, sp.y + 3.2 + this.world.awakeningProgress * 2.4, sp.z),
        1.6
      );
      if (this.cinematicTimer >= 3.8) {
        this.screen = 'gameover';
        this.ui.showVictory(this.elapsedTime, this.possessionsCount);
        this.syncWindowState();
      }
      return;
    }

    if (this.screen !== 'playing') {
      return;
    }

    this.elapsedTime += dt;
    this.ui.updateToast(dt);

    // Cooldowns & timers
    for (const k of ALL_BODY_SPECIES) {
      if (this.abilityCooldowns[k] > 0) {
        this.abilityCooldowns[k] = Math.max(0, this.abilityCooldowns[k] - dt);
      }
    }
    if (this.scentTimer > 0) {
      this.scentTimer = Math.max(0, this.scentTimer - dt);
      if (this.scentTimer <= 0) {
        this.ui.updateAura(this.activeBody, false, this.visionTimer > 0);
      }
    }
    if (this.visionTimer > 0) {
      this.visionTimer = Math.max(0, this.visionTimer - dt);
      if (this.visionTimer <= 0) {
        this.ui.updateAura(this.activeBody, this.scentTimer > 0, false);
      }
    }
    if (this.camShake > 0) {
      this.camShake = Math.max(0, this.camShake - dt * 1.6);
    }

    // Possession transition arc
    if (this.transition.active) {
      const tr = this.transition;
      tr.progress = Math.min(1, tr.progress + dt / tr.duration);
      const ease = tr.progress < 0.5
        ? 2 * tr.progress * tr.progress
        : 1 - Math.pow(-2 * tr.progress + 2, 2) / 2;

      if (tr.toHost) {
        tr.targetPos.copy(tr.toHost.position).add(new THREE.Vector3(0, tr.toHost.config.height * 0.65, 0));
      }
      const arcPos = new THREE.Vector3().lerpVectors(tr.fromPos, tr.targetPos, ease);
      arcPos.y += Math.sin(tr.progress * Math.PI) * 1.6;
      this.echoVisual.update(dt, arcPos, 1.5);
      this.camFocusPos.lerp(arcPos, Math.min(1, dt * 10));
      this.updateCamera(dt);

      if (tr.progress >= 1) {
        this.completeTransition();
      }
      this.syncWindowState();
      return;
    }

    // Active vessel dedicated movement & physics controller
    this.updatePlayerMovement(dt);

    // Update all unpossessed AI + all vessel animations & vision beacons
    this.updateAllHostsAIAndAnim(dt);

    if (this.activeBody === 'echo') {
      this.echoVisual.setVisible(true);
      this.echoVisual.update(dt, this.echoPos, 1.0);
    }

    // Dynamic continuous engine / rotor / wind audio
    this.audio.updateVesselLoops(this.activeBody, this.telemetry, true);

    // Mission progression, targeting, camera, lighting, HUD
    this.updateMissionProgress();
    this.updateTargetingAndPrompts(dt);
    this.updateCamera(dt);
    this.updateSunShadowFocus(this.getActivePosition());

    const activePos = this.getActivePosition();
    const objPos = this.getCurrentObjectivePosition();
    const objAngle = Math.atan2(objPos.x - activePos.x, -(objPos.z - activePos.z));
    this.ui.updateCompass(this.camYaw, objAngle);

    const cfg = BODY_CONFIGS[this.activeBody];
    const readyFrac = 1 - this.abilityCooldowns[this.activeBody] / cfg.abilityCooldown;
    this.ui.updateAbilityCooldown(readyFrac);
    this.ui.updateTelemetry(this.activeBody, this.telemetry);

    this.syncWindowState();
  }

  private updateAllHostsAIAndAnim(dt: number): void {
    for (const h of this.hostList) {
      if (!h.isPossessed) {
        if (h.species === 'car') {
          this.carCtrl.updateIdleParked(dt, h.position, h.velocity, this.world, h.pose);
        } else if (h.species === 'motorcycle') {
          this.motoCtrl.updateIdleParked(dt, h.position, h.velocity, this.world, h.pose);
        } else if (h.species === 'drone') {
          this.droneCtrl.updateIdleAutonomous(dt, h.position, h.velocity, this.world, h.pose);
        } else if (h.species === 'bird') {
          this.birdCtrl.updateIdleAutonomous(dt, h.position, h.velocity, h, h.homePos, this.world, h.pose);
        } else {
          h.updateAutonomousAI(
            dt,
            (x, z) => this.world.getTerrainHeight(x, z),
            (p, r, ht, cf, ie) => this.world.resolveCollision(p, r, ht, cf, ie)
          );
        }
      }
      const hSpeed = Math.hypot(h.velocity.x, h.velocity.z);
      const sprinting = h.isPossessed && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
      h.updateAnimation(dt, hSpeed, sprinting);
      h.setVisionHighlight(this.world.visionIntensity);
    }
  }

  private updatePlayerMovement(dt: number): void {
    const cfg = BODY_CONFIGS[this.activeBody];
    const gp = this.pollHardwareGamepad(dt);

    let inX = gp.moveX;
    let inZ = gp.moveZ;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inZ -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inZ += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inX += 1;

    const sprinting =
      gp.sprint || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    const ctrlInput: VesselControlInput = {
      forward: THREE.MathUtils.clamp(-inZ, -1, 1),
      right: THREE.MathUtils.clamp(inX, -1, 1),
      ascend: gp.ascend || this.keys.has('Space'),
      descend: gp.descend || this.keys.has('ControlLeft') || this.keys.has('ControlRight'),
      boost: sprinting,
      handbrake: this.keys.has('Space'),
      flapJustPressed: this.flapQueued,
      camYaw: this.camYaw,
      camPitch: this.camPitch,
    };
    this.flapQueued = false;

    // 1. Dedicated Automobile Controller
    if (this.activeBody === 'car') {
      const car = this.hosts.car;
      this.carCtrl.update(
        dt,
        car.position,
        car.velocity,
        car,
        ctrlInput,
        this.world,
        car.pose,
        this.telemetry,
        (strength) => {
          this.audio.play('vehicle_impact', 0.45 + strength * 0.45);
          this.camShake = Math.max(this.camShake, strength * 0.35);
        }
      );
      // Smooth driving follow-camera alignment when moving & not manually dragging
      if (!this.mouseDragging && Math.abs(this.carCtrl.forwardSpeed) > 1.5) {
        let diff = car.yaw - this.camYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.camYaw += diff * Math.min(1, dt * 2.2);
      }
      return;
    }

    // 2. Dedicated Motorcycle Controller
    if (this.activeBody === 'motorcycle') {
      const moto = this.hosts.motorcycle;
      this.motoCtrl.update(
        dt,
        moto.position,
        moto.velocity,
        moto,
        ctrlInput,
        this.world,
        moto.pose,
        this.telemetry,
        (strength) => {
          this.audio.play('vehicle_impact', 0.4 + strength * 0.4, 1.2);
          this.camShake = Math.max(this.camShake, strength * 0.3);
        }
      );
      if (!this.mouseDragging && Math.abs(this.motoCtrl.forwardSpeed) > 1.5) {
        let diff = moto.yaw - this.camYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.camYaw += diff * Math.min(1, dt * 2.6);
      }
      return;
    }

    // 3. Dedicated Quadcopter Drone Controller
    if (this.activeBody === 'drone') {
      const drone = this.hosts.drone;
      this.droneCtrl.update(
        dt,
        drone.position,
        drone.velocity,
        drone,
        ctrlInput,
        this.world,
        drone.pose,
        this.telemetry
      );
      return;
    }

    // 4. Dedicated Biological Avian Bird Controller
    if (this.activeBody === 'bird') {
      const bird = this.hosts.bird;
      this.birdCtrl.update(
        dt,
        bird.position,
        bird.velocity,
        bird,
        ctrlInput,
        this.world,
        bird.pose,
        this.telemetry,
        () => this.audio.play('bird_flap', 0.65, 0.92 + Math.random() * 0.16)
      );
      if (!this.mouseDragging && this.birdCtrl.flightMode !== 'PERCHED') {
        let diff = bird.yaw - this.camYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.camYaw += diff * Math.min(1, dt * 2.0);
      }
      return;
    }

    // 5. Existing Spiritual Echo & Ground Biological Host Controllers (Fox, Human Scout, Stoneback)
    const inputLen = Math.hypot(inX, inZ);
    if (inputLen > 1) {
      inX /= inputLen;
      inZ /= inputLen;
    }

    const maxSpeed = sprinting ? cfg.sprintSpeed : cfg.moveSpeed;
    this.tmpForward.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    this.tmpRight.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
    this.tmpMove.set(0, 0, 0);
    this.tmpMove.addScaledVector(this.tmpForward, -inZ);
    this.tmpMove.addScaledVector(this.tmpRight, inX);

    const isMoving = inputLen > 0.05;

    if (this.activeBody === 'echo') {
      const targetVx = this.tmpMove.x * maxSpeed;
      const targetVz = this.tmpMove.z * maxSpeed;
      const blend = Math.min(1, dt * cfg.accel);
      this.echoVel.x += (targetVx - this.echoVel.x) * blend;
      this.echoVel.z += (targetVz - this.echoVel.z) * blend;

      this.echoPos.x += this.echoVel.x * dt;
      this.echoPos.z += this.echoVel.z * dt;
      this.world.resolveCollision(this.echoPos, cfg.radius, cfg.height, true, true);

      const groundY = Math.max(-0.35, this.world.getTerrainHeight(this.echoPos.x, this.echoPos.z));
      const desiredY = groundY + 1.45;
      this.echoVel.y += (desiredY - this.echoPos.y) * 9.0 * dt;
      this.echoVel.y *= Math.pow(0.08, dt);
      this.echoPos.y = Math.max(groundY + 0.65, this.echoPos.y + this.echoVel.y * dt);

      if (isMoving) {
        this.echoYaw = Math.atan2(-this.tmpMove.x, -this.tmpMove.z);
      }
      this.telemetry.speedKmh = Math.round(Math.hypot(this.echoVel.x, this.echoVel.z) * 3.6);
      this.telemetry.altitude = Math.round(Math.max(0, this.echoPos.y - groundY) * 10) / 10;
      return;
    }

    const host = this.hosts[this.activeBody];
    let targetVx = this.tmpMove.x * maxSpeed;
    let targetVz = this.tmpMove.z * maxSpeed;

    if (this.activeBody === 'fox' && this.foxDashTimer > 0) {
      this.foxDashTimer = Math.max(0, this.foxDashTimer - dt);
      targetVx = this.foxDashDir.x * 20.5;
      targetVz = this.foxDashDir.z * 20.5;
    }

    const blend = Math.min(1, dt * (host.grounded ? cfg.accel : cfg.accel * 0.35));
    host.velocity.x += (targetVx - host.velocity.x) * blend;
    host.velocity.z += (targetVz - host.velocity.z) * blend;

    host.position.x += host.velocity.x * dt;
    host.position.z += host.velocity.z * dt;
    this.world.resolveCollision(
      host.position,
      cfg.radius,
      cfg.height,
      false,
      false,
      this.activeBody === 'stoneback'
    );

    const groundY = this.world.getTerrainHeight(host.position.x, host.position.z);
    host.velocity.y -= cfg.gravity * dt;
    host.position.y += host.velocity.y * dt;

    if (host.position.y <= groundY) {
      if (!host.grounded && host.velocity.y < -3.5) {
        host.triggerLanding();
        this.audio.playFootstep(this.activeBody, true);
        if (this.activeBody === 'stoneback') this.camShake = Math.max(this.camShake, 0.25);
      }
      host.position.y = groundY;
      host.velocity.y = 0;
      host.grounded = true;
    } else if (host.position.y > groundY + 0.18) {
      host.grounded = false;
    }

    if (isMoving) {
      const targetYaw = Math.atan2(-this.tmpMove.x, -this.tmpMove.z);
      let diff = targetYaw - host.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      host.yaw += diff * Math.min(1, dt * cfg.turnSpeed);
    }

    const speed = Math.hypot(host.velocity.x, host.velocity.z);
    this.telemetry.speedKmh = Math.round(speed * 3.6);
    this.telemetry.altitude = 0;

    if (host.grounded && speed > 0.8) {
      const interval = cfg.stepInterval / (sprinting ? 1.28 : 1.0);
      this.stepTimer += dt;
      if (this.stepTimer >= interval) {
        this.stepTimer = 0;
        this.audio.playFootstep(this.activeBody, sprinting);
        if (this.activeBody === 'stoneback') {
          this.camShake = Math.max(this.camShake, sprinting ? 0.16 : 0.09);
        }
      }
    } else {
      this.stepTimer = cfg.stepInterval * 0.6;
    }
  }

  private updateMissionProgress(): void {
    const pos = this.getActivePosition();

    // Stage 1 -> Stage 2 when slipping north through the rocky burrow (z < 0.5)
    if (this.stage === 1 && !this.foxPassedTunnel && pos.z < 0.5) {
      this.foxPassedTunnel = true;
      this.stage = 2;
      this.ui.updateStage(2);
      this.ui.showToast('You reached the Sunken Ruins! Find the Human Scout to open the gate.', 3.6);
      this.saveCheckpoint();
    }
  }

  private updateTargetingAndPrompts(dt: number): void {
    const activePos = this.getActivePosition();
    const camDir = new THREE.Vector3();
    this.camera.getWorldDirection(camDir);

    let bestHost: HostEntity | null = null;
    let bestScore = Infinity;

    for (const h of this.hostList) {
      if (h.isPossessed) {
        h.setTargeted(false, dt);
        continue;
      }
      const dist = activePos.distanceTo(h.position);
      const maxRange = h.species === 'bird' ? 12.0 : 10.5;
      if (dist <= maxRange) {
        const hostCenter = h.position.clone().add(new THREE.Vector3(0, h.config.height * 0.5, 0));
        const toHost = hostCenter.sub(this.camera.position).normalize();
        const dot = camDir.dot(toHost);
        if (dot > 0.28 || dist < 4.8) {
          const score = dist - dot * 3.5;
          if (score < bestScore) {
            bestScore = score;
            bestHost = h;
          }
        }
      }
      h.setTargeted(false, dt);
    }

    this.targetedHost = bestHost;
    if (bestHost) {
      bestHost.setTargeted(true, dt);
      this.ui.setContextPrompt('E', `Possess ${bestHost.config.name}`);
      return;
    }

    if (this.activeBody === 'human' && !this.world.gateOpen) {
      if (Math.hypot(activePos.x - this.world.runePedestalPos.x, activePos.z - this.world.runePedestalPos.z) < 5.0) {
        this.ui.setContextPrompt('F', 'Activate Ancient Rune Mechanism');
        return;
      }
    }
    if (this.activeBody === 'stoneback' && !this.world.wallShattered) {
      if (Math.hypot(activePos.x - this.world.crackedWallPos.x, activePos.z - this.world.crackedWallPos.z) < 7.2) {
        this.ui.setContextPrompt('F', 'Shatter Cracked Stone Wall');
        return;
      }
    }
    if (this.world.wallShattered) {
      if (Math.hypot(activePos.x - this.world.sanctuaryPos.x, activePos.z - this.world.sanctuaryPos.z) < 6.2) {
        this.ui.setContextPrompt('F', 'Awaken the Sanctuary');
        return;
      }
    }

    this.ui.setContextPrompt(null, null);
  }

  private updateCamera(dt: number): void {
    const cfg = BODY_CONFIGS[this.activeBody];
    const desiredDist = Math.max(
      cfg.cameraMinDist,
      Math.min(cfg.cameraMaxDist, cfg.cameraDistance * this.camZoomFactor)
    );

    // Dynamic speed FOV & Drone optical camera zoom
    let targetFov = cfg.cameraFov;
    if (this.activeBody === 'drone') {
      targetFov = cfg.cameraFov / this.droneCtrl.zoomLevel;
    } else if (this.activeBody === 'car' || this.activeBody === 'motorcycle' || this.activeBody === 'bird') {
      targetFov = cfg.cameraFov + Math.min(12, this.telemetry.speedKmh * 0.12);
    }

    const lerpRate = Math.min(1, dt * 6.5);
    this.curCamDist += (desiredDist - this.curCamDist) * lerpRate;
    this.curCamHeight += (cfg.cameraHeight - this.curCamHeight) * lerpRate;
    if (Math.abs(this.curCamFov - targetFov) > 0.05) {
      this.curCamFov += (targetFov - this.curCamFov) * lerpRate;
      this.camera.fov = this.curCamFov;
      this.camera.updateProjectionMatrix();
    }

    if (!this.transition.active) {
      const p = this.getActivePosition();
      this.tmpCamTarget.set(p.x, p.y + this.curCamHeight, p.z);
      this.camFocusPos.lerp(this.tmpCamTarget, Math.min(1, dt * 12));
    }

    const cosPitch = Math.cos(this.camPitch);
    const sinPitch = Math.sin(this.camPitch);
    const offsetX = Math.sin(this.camYaw) * cosPitch * this.curCamDist;
    const offsetY = sinPitch * this.curCamDist;
    const offsetZ = Math.cos(this.camYaw) * cosPitch * this.curCamDist;

    this.tmpCamDesired.set(
      this.camFocusPos.x + offsetX,
      this.camFocusPos.y + offsetY,
      this.camFocusPos.z + offsetZ
    );

    this.tmpRayDir.subVectors(this.tmpCamDesired, this.camFocusPos);
    const desiredLen = this.tmpRayDir.length();
    let finalDist = desiredLen;

    if (desiredLen > 0.1) {
      this.tmpRayDir.divideScalar(desiredLen);
      this.cameraRaycaster.set(this.camFocusPos, this.tmpRayDir);
      this.cameraRaycaster.near = 0.25;
      this.cameraRaycaster.far = desiredLen;
      const hits = this.cameraRaycaster.intersectObjects(this.world.cameraRayMeshes, false);
      if (hits.length > 0 && hits[0].distance < finalDist) {
        finalDist = Math.max(1.25, hits[0].distance - 0.35);
      }
    }

    this.camera.position.copy(this.camFocusPos).addScaledVector(this.tmpRayDir, finalDist);

    const camGround = this.world.getTerrainHeight(this.camera.position.x, this.camera.position.z) + 0.45;
    if (this.camera.position.y < camGround) {
      this.camera.position.y = camGround;
    }

    if (this.camShake > 0.005) {
      const s = this.camShake * 0.22;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }

    this.camera.lookAt(this.camFocusPos);
  }

  private updateSunShadowFocus(pos: THREE.Vector3): void {
    this.sunLight.position.copy(pos).add(this.sunOffset);
    this.sunLight.target.position.copy(pos);
    this.sunLight.target.updateMatrixWorld();
  }

  private getCurrentObjectivePosition(): THREE.Vector3 {
    if (this.stage === 1) {
      return this.activeBody === 'fox' ? this.world.foxTunnelEntrance : this.hosts.fox.position;
    }
    if (this.stage === 2) {
      return this.activeBody === 'human' ? this.world.runePedestalPos : this.hosts.human.position;
    }
    if (this.stage === 3) {
      return this.activeBody === 'stoneback' ? this.world.crackedWallPos : this.hosts.stoneback.position;
    }
    return this.world.sanctuaryPos;
  }

  // ---------------------------------------------------------
  // DETERMINISTIC DEBUG / PLAYTEST HANDLE (window.game)
  // ---------------------------------------------------------
  private syncWindowState(): void {
    if (!window.game) return;
    const p = this.getActivePosition();
    const yaw = this.activeBody === 'echo' ? this.echoYaw : this.hosts[this.activeBody].yaw;
    window.game.state = {
      screen: this.screen,
      score: (this.stage - 1) * 250 + this.possessionsCount * 50,
      lives: 1,
      stage: this.stage,
      activeBody: this.activeBody,
      gateOpen: this.world.gateOpen,
      wallShattered: this.world.wallShattered,
      scentActive: this.scentTimer > 0,
      visionActive: this.visionTimer > 0,
      possessing: this.transition.active,
      targetHost: this.targetedHost ? this.targetedHost.species : null,
      speedKmh: this.telemetry.speedKmh,
      altitude: this.telemetry.altitude,
      player: {
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        yaw: Math.round(yaw * 100) / 100,
      },
    };
  }

  private registerWindowHandle(): void {
    const handle: GameHandle = {
      state: {
        screen: 'title',
        score: 0,
        lives: 1,
        stage: 1,
        activeBody: 'echo',
        gateOpen: false,
        wallShattered: false,
        scentActive: false,
        visionActive: false,
        possessing: false,
        targetHost: null,
        speedKmh: 0,
        altitude: 0,
        player: { x: 0, y: 1.8, z: 42, yaw: 0 },
      },
      sim: (seconds: number) => {
        const steps = Math.max(1, Math.round(seconds * 60));
        const dt = seconds / steps;
        for (let i = 0; i < steps; i++) {
          this.step(dt);
        }
        this.composer.render();
      },
      pause: () => this.pauseGame(),
      resume: () => this.resumeGame(),
      startNewGame: () => this.startNewGame(),
      teleportToStage: (stage: MissionStage) => {
        if (this.screen === 'title') this.startNewGame();
        this.stage = stage;
        this.ui.updateStage(stage);
        for (const h of this.hostList) h.isPossessed = false;
        if (stage === 1) {
          this.echoPos.set(2.5, this.world.getTerrainHeight(2.5, 29) + 1.45, 29);
          this.activeBody = 'echo';
          this.echoVisual.setVisible(true);
          this.camYaw = 0;
        } else if (stage === 2) {
          this.foxPassedTunnel = true;
          this.activeBody = 'human';
          this.hosts.human.isPossessed = true;
          this.hosts.human.position.set(11, this.world.getTerrainHeight(11, -13.5), -13.5);
          this.echoVisual.setVisible(false);
          this.camYaw = 0.6;
        } else if (stage === 3) {
          this.foxPassedTunnel = true;
          this.world.openGate();
          this.activeBody = 'stoneback';
          this.hosts.stoneback.isPossessed = true;
          this.hosts.stoneback.position.set(-13, this.world.getTerrainHeight(-13, -43.5), -43.5);
          this.echoVisual.setVisible(false);
          this.camYaw = 0.1;
        } else if (stage === 4) {
          this.foxPassedTunnel = true;
          this.world.openGate();
          this.world.shatterCrackedWall();
          this.activeBody = 'stoneback';
          this.hosts.stoneback.isPossessed = true;
          this.hosts.stoneback.position.set(-16, this.world.getTerrainHeight(-16, -61.5), -61.5);
          this.echoVisual.setVisible(false);
          this.camYaw = 0;
        }
        this.ui.updateBody(this.activeBody);
        this.ui.updateAura(this.activeBody, false, false);
        this.step(0.016);
        this.composer.render();
      },
      teleportToVessel: (species: BodySpecies) => {
        if (this.screen === 'title') this.startNewGame();
        for (const h of this.hostList) h.isPossessed = false;
        this.transition.active = false;
        if (species === 'echo') {
          this.activeBody = 'echo';
          this.echoVisual.setVisible(true);
        } else {
          const target = this.hosts[species];
          // Place The Echo right in front of the vessel so E possession or direct control works cleanly
          this.activeBody = 'echo';
          this.echoVisual.setVisible(true);
          const offsetZ = species === 'car' ? 5.2 : 3.6;
          this.echoPos.set(
            target.position.x,
            this.world.getTerrainHeight(target.position.x, target.position.z + offsetZ) + 1.45,
            target.position.z + offsetZ
          );
          this.camYaw = 0;
          this.camPitch = 0.15;
          this.camFocusPos.copy(this.echoPos);
        }
        this.ui.updateBody(this.activeBody);
        this.ui.updateAura(this.activeBody, false, false);
        this.step(0.016);
        this.composer.render();
      },
      triggerPossess: () => this.triggerPossess(),
      triggerExit: () => this.triggerExit(),
      triggerAbility: () => this.triggerAbility(),
    };

    window.game = handle;
    this.syncWindowState();
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.audio.stopVesselLoops();
    this.unsubscribeAutoSave();
  }
}
