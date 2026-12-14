import type { BodySpecies, GameSettings, VesselTelemetry } from './types';

export type SfxKey =
  | 'possess'
  | 'exit'
  | 'step_fox'
  | 'step_human'
  | 'step_stoneback'
  | 'fox_ability'
  | 'rune_gate'
  | 'smash'
  | 'awakening'
  | 'ui_click'
  | 'car_start'
  | 'car_engine'
  | 'tire_skid'
  | 'vehicle_impact'
  | 'moto_start'
  | 'moto_engine'
  | 'drone_start'
  | 'drone_rotor'
  | 'bird_flap'
  | 'bird_call'
  | 'bird_glide'
  | 'vision_scan';

const SFX_URLS: Record<SfxKey, string> = {
  possess: 'assets/audio/sfx_possess.wav',
  exit: 'assets/audio/sfx_exit.wav',
  step_fox: 'assets/audio/sfx_step_fox.wav',
  step_human: 'assets/audio/sfx_step_human.wav',
  step_stoneback: 'assets/audio/sfx_step_stoneback.wav',
  fox_ability: 'assets/audio/sfx_fox_ability.wav',
  rune_gate: 'assets/audio/sfx_rune_gate.wav',
  smash: 'assets/audio/sfx_smash.wav',
  awakening: 'assets/audio/sfx_awakening.wav',
  ui_click: 'assets/audio/sfx_ui_click.wav',
  car_start: 'assets/audio/sfx_car_start.wav',
  car_engine: 'assets/audio/sfx_car_engine.wav',
  tire_skid: 'assets/audio/sfx_tire_skid.wav',
  vehicle_impact: 'assets/audio/sfx_vehicle_impact.wav',
  moto_start: 'assets/audio/sfx_moto_start.wav',
  moto_engine: 'assets/audio/sfx_moto_engine.wav',
  drone_start: 'assets/audio/sfx_drone_start.wav',
  drone_rotor: 'assets/audio/sfx_drone_rotor.wav',
  bird_flap: 'assets/audio/sfx_bird_flap.wav',
  bird_call: 'assets/audio/sfx_bird_call.wav',
  bird_glide: 'assets/audio/sfx_bird_glide.wav',
  vision_scan: 'assets/audio/sfx_vision_scan.wav',
};

interface LoopChannel {
  key: SfxKey;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private ambGain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private ambSource: AudioBufferSourceNode | null = null;
  private bgmEl: HTMLAudioElement | null = null;
  private unlocked = false;
  private loadingStarted = false;
  private settings: GameSettings;

  // Dynamic looping channels for vehicles & aerial vessels
  private engineLoop: LoopChannel | null = null;
  private skidLoop: LoopChannel | null = null;

  constructor(settings: GameSettings) {
    this.settings = { ...settings };
  }

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.bgmEl && this.bgmEl.paused && !this.settings.muted) {
        void this.bgmEl.play().catch(() => {});
      }
      return;
    }

    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.ambGain = this.ctx.createGain();

      this.sfxGain.connect(this.masterGain);
      this.ambGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.unlocked = true;
      this.applySettings(this.settings);

      if (!this.loadingStarted) {
        this.loadingStarted = true;
        void this.preloadAll();
      }

      // Start orchestral valley background music
      this.bgmEl = new Audio('assets/audio/bgm_valley.mp3');
      this.bgmEl.loop = true;
      this.bgmEl.volume = this.computeMusicVol();
      void this.bgmEl.play().catch(() => {});
    } catch {
      // Headless or audio-restricted environment
    }
  }

  private async preloadAll(): Promise<void> {
    if (!this.ctx) return;
    const entries: Array<[string, string]> = [
      ...Object.entries(SFX_URLS),
      ['amb_forest', 'assets/audio/amb_forest.wav'],
    ];

    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const resp = await fetch(url);
          if (!resp.ok) return;
          const arr = await resp.arrayBuffer();
          if (!this.ctx) return;
          const decoded = await this.ctx.decodeAudioData(arr);
          this.buffers.set(key, decoded);
          if (key === 'amb_forest') {
            this.startAmbienceLoop();
          }
        } catch {
          // Ignore individual audio load failure
        }
      })
    );
  }

  private startAmbienceLoop(): void {
    if (!this.ctx || !this.ambGain || this.ambSource) return;
    const buf = this.buffers.get('amb_forest');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.ambGain);
    src.start(0);
    this.ambSource = src;
  }

  private computeMusicVol(): number {
    if (this.settings.muted) return 0;
    return Math.max(0, Math.min(1, this.settings.masterVolume * this.settings.musicVolume * 0.55));
  }

  public applySettings(settings: GameSettings): void {
    this.settings = { ...settings };
    const m = settings.muted ? 0 : settings.masterVolume;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m, this.ctx.currentTime, 0.04);
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(settings.sfxVolume, this.ctx.currentTime, 0.04);
    }
    if (this.ambGain && this.ctx) {
      this.ambGain.gain.setTargetAtTime(settings.sfxVolume * 0.42, this.ctx.currentTime, 0.04);
    }
    if (this.bgmEl) {
      this.bgmEl.volume = this.computeMusicVol();
    }
  }

  public play(key: SfxKey, volume = 1.0, playbackRate = 1.0): void {
    if (!this.ctx || !this.sfxGain || this.settings.muted) return;
    const buf = this.buffers.get(key);
    if (!buf) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = playbackRate;
      const gain = this.ctx.createGain();
      gain.gain.value = volume;
      src.connect(gain);
      gain.connect(this.sfxGain);
      src.start(0);
    } catch {
      // Ignore
    }
  }

  public playFootstep(body: BodySpecies, sprinting: boolean): void {
    if (body === 'echo') return;
    const jitter = 0.92 + Math.random() * 0.16;
    if (body === 'fox') {
      this.play('step_fox', sprinting ? 0.52 : 0.36, jitter * (sprinting ? 1.12 : 1.0));
    } else if (body === 'human') {
      this.play('step_human', sprinting ? 0.62 : 0.45, jitter);
    } else if (body === 'stoneback') {
      this.play('step_stoneback', sprinting ? 0.95 : 0.78, jitter * 0.95);
    }
  }

  private stopChannel(ch: LoopChannel | null): null {
    if (!ch) return null;
    try {
      ch.source.stop();
      ch.source.disconnect();
      ch.gain.disconnect();
    } catch {
      // Ignore
    }
    return null;
  }

  private ensureChannel(current: LoopChannel | null, key: SfxKey): LoopChannel | null {
    if (!this.ctx || !this.sfxGain) return null;
    if (current && current.key === key) return current;
    if (current) this.stopChannel(current);
    const buf = this.buffers.get(key);
    if (!buf) return null;
    try {
      const source = this.ctx.createBufferSource();
      source.buffer = buf;
      source.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = 0.0001;
      source.connect(gain);
      gain.connect(this.sfxGain);
      source.start(0);
      return { key, source, gain };
    } catch {
      return null;
    }
  }

  public stopVesselLoops(): void {
    this.engineLoop = this.stopChannel(this.engineLoop);
    this.skidLoop = this.stopChannel(this.skidLoop);
  }

  /**
   * Smoothly modulates continuous engine, rotor, tire skid, and gliding wind audio
   * based on the currently possessed vessel and live telemetry.
   */
  public updateVesselLoops(body: BodySpecies, tel: VesselTelemetry, playing: boolean): void {
    if (!this.ctx || !this.sfxGain || !playing || this.settings.muted) {
      if (this.engineLoop && this.ctx) {
        this.engineLoop.gain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.08);
      }
      if (this.skidLoop && this.ctx) {
        this.skidLoop.gain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.06);
      }
      return;
    }

    const now = this.ctx.currentTime;
    let desiredKey: SfxKey | null = null;
    let targetVol = 0;
    let targetPitch = 1.0;

    if (body === 'car') {
      desiredKey = 'car_engine';
      const speedNorm = Math.min(1.3, tel.speedKmh / 70);
      targetVol = 0.24 + speedNorm * 0.28 + (tel.boosting ? 0.12 : 0);
      // Simulate subtle gear-step RPM curve
      const gearPitch = 0.78 + (speedNorm % 0.42) * 1.4 + speedNorm * 0.65 + (tel.boosting ? 0.22 : 0);
      targetPitch = Math.max(0.72, Math.min(2.15, gearPitch));
    } else if (body === 'motorcycle') {
      desiredKey = 'moto_engine';
      const speedNorm = Math.min(1.4, tel.speedKmh / 85);
      targetVol = 0.22 + speedNorm * 0.30 + (tel.boosting ? 0.12 : 0);
      const gearPitch = 0.82 + (speedNorm % 0.35) * 1.65 + speedNorm * 0.72 + (tel.boosting ? 0.26 : 0);
      targetPitch = Math.max(0.78, Math.min(2.35, gearPitch));
    } else if (body === 'drone') {
      desiredKey = 'drone_rotor';
      const thrust = Math.max(0.15, Math.min(1.2, tel.rotorThrottle));
      targetVol = 0.18 + thrust * 0.26;
      targetPitch = 0.85 + thrust * 0.58;
    } else if (body === 'bird') {
      desiredKey = 'bird_glide';
      const airNorm = Math.min(1.2, tel.speedKmh / 65);
      const airborne = tel.flightMode !== 'PERCHED';
      targetVol = airborne ? 0.06 + airNorm * 0.32 : 0.0;
      targetPitch = 0.78 + airNorm * 0.65 + (tel.flightMode === 'DIVE' ? 0.28 : 0);
    }

    if (desiredKey) {
      this.engineLoop = this.ensureChannel(this.engineLoop, desiredKey);
      if (this.engineLoop) {
        this.engineLoop.gain.gain.setTargetAtTime(targetVol, now, 0.07);
        this.engineLoop.source.playbackRate.setTargetAtTime(targetPitch, now, 0.06);
      }
    } else if (this.engineLoop) {
      this.engineLoop.gain.gain.setTargetAtTime(0.0, now, 0.08);
    }

    // Tire friction / gravel braking loop for Car & Motorcycle
    if ((body === 'car' || body === 'motorcycle') && tel.skidIntensity > 0.06) {
      this.skidLoop = this.ensureChannel(this.skidLoop, 'tire_skid');
      if (this.skidLoop) {
        this.skidLoop.gain.gain.setTargetAtTime(Math.min(0.45, tel.skidIntensity * 0.42), now, 0.05);
        this.skidLoop.source.playbackRate.setTargetAtTime(0.85 + tel.skidIntensity * 0.45, now, 0.06);
      }
    } else if (this.skidLoop) {
      this.skidLoop.gain.gain.setTargetAtTime(0.0, now, 0.06);
    }
  }
}
