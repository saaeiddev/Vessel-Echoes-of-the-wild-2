export type BodySpecies =
  | 'echo'
  | 'fox'
  | 'human'
  | 'stoneback'
  | 'car'
  | 'motorcycle'
  | 'drone'
  | 'bird';

export type HostSpecies = Exclude<BodySpecies, 'echo'>;

export type VesselCategory =
  | 'spirit'
  | 'biological'
  | 'mechanical'
  | 'aerial_mechanical'
  | 'aerial_biological';

export type GameScreen = 'title' | 'playing' | 'paused' | 'cinematic' | 'gameover';

export type MissionStage = 1 | 2 | 3 | 4 | 5;
// 1: Discover Fox & pass burrow
// 2: Discover Human Scout & open ancient gate
// 3: Discover Stoneback & smash cracked wall
// 4: Reach Sanctuary & awaken altar
// 5: Completed

export interface BodyConfig {
  id: BodySpecies;
  name: string;
  speciesTag: string;
  category: VesselCategory;
  moveSpeed: number;
  sprintSpeed: number;
  accel: number;
  turnSpeed: number;
  jumpVelocity: number;
  gravity: number;
  radius: number;
  height: number;
  canFloat: boolean;
  cameraDistance: number;
  cameraMinDist: number;
  cameraMaxDist: number;
  cameraHeight: number;
  cameraFov: number;
  stepInterval: number;
  abilityName: string;
  abilityDesc: string;
  abilityCooldown: number;
  iconSvg: string;
}

export type BirdFlightMode = 'PERCHED' | 'FLAP' | 'GLIDE' | 'DIVE';

export interface VesselTelemetry {
  speedKmh: number;
  altitude: number;
  battery: number;      // 0..100 (Drone)
  stamina: number;      // 0..100 (Bird)
  flightMode: BirdFlightMode;
  braking: boolean;
  boosting: boolean;
  skidIntensity: number; // 0..1
  rotorThrottle: number; // 0..1
  zoomLevel: number;     // 1.0..3.0 (Drone optical zoom)
}

export interface GameSettings {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  sensitivity: number;
  invertY: boolean;
  muted: boolean;
}

export interface SaveData {
  schemaVersion: number;
  stage: MissionStage;
  activeBody: BodySpecies;
  gateOpen: boolean;
  wallShattered: boolean;
  foxPassedTunnel: boolean;
  elapsedTime: number;
  possessionsCount: number;
  positions: Record<BodySpecies, { x: number; y: number; z: number }>;
}

export interface GameStateSnapshot {
  screen: GameScreen;
  score: number;
  lives: number;
  stage: MissionStage;
  activeBody: BodySpecies;
  gateOpen: boolean;
  wallShattered: boolean;
  scentActive: boolean;
  visionActive: boolean;
  possessing: boolean;
  targetHost: string | null;
  speedKmh: number;
  altitude: number;
  player: { x: number; y: number; z: number; yaw: number };
}

export interface GameHandle {
  state: GameStateSnapshot;
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  startNewGame(): void;
  teleportToStage(stage: MissionStage): void;
  teleportToVessel(species: BodySpecies): void;
  triggerPossess(): boolean;
  triggerExit(): boolean;
  triggerAbility(): boolean;
}

declare global {
  interface Window {
    game?: GameHandle;
    pillowfort?: {
      storage?: {
        get<T = unknown>(key: string, defaultValue?: T): Promise<T | null>;
        set<T>(key: string, value: T): Promise<T>;
        delete(key: string): Promise<void>;
        clear(): Promise<void>;
        keys(): Promise<string[]>;
        onAutoSave?(
          cb: (reason: string) => Record<string, unknown> | void,
          options?: { intervalMs?: number; key?: string }
        ): () => void;
      };
      gamepad?: {
        setControls(controls: Record<string, unknown> | null): void;
      };
    };
  }
}
