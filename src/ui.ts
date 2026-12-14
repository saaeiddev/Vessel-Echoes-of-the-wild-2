import { BODY_CONFIGS } from './bodies';
import type { BodySpecies, GameScreen, GameSettings, MissionStage, VesselTelemetry } from './types';

export interface UIHandlers {
  onNewGame: () => void;
  onContinue: () => void;
  onResume: () => void;
  onRestart: () => void;
  onMainMenu: () => void;
  onPauseClick: () => void;
  onMuteToggle: () => void;
  onSettingsChange: (settings: GameSettings) => void;
}

const STAGE_INFO: Record<MissionStage, { tag: string; text: string }> = {
  1: { tag: 'Stage I', text: 'Possess the Wild Fox [E], use Scent Vision [F], and slip through the low rocky burrow.' },
  2: { tag: 'Stage II', text: 'Possess the Human Scout [E] in the ruins and activate the Ancient Rune [F] to open the gate.' },
  3: { tag: 'Stage III', text: 'Cross the bridge, possess the Stoneback [E], and smash the Cracked Stone Wall [F].' },
  4: { tag: 'Stage IV', text: 'Enter the Sanctuary of Echoes and awaken the Ancient Altar [F].' },
  5: { tag: 'Awakened', text: 'The First Awakening is complete.' },
};

const COMPASS_POINTS: Array<{ label: string; angle: number; cardinal: boolean }> = [
  { label: 'N', angle: 0, cardinal: true },
  { label: 'NE', angle: Math.PI * 0.25, cardinal: false },
  { label: 'E', angle: Math.PI * 0.5, cardinal: true },
  { label: 'SE', angle: Math.PI * 0.75, cardinal: false },
  { label: 'S', angle: Math.PI, cardinal: true },
  { label: 'SW', angle: -Math.PI * 0.75, cardinal: false },
  { label: 'W', angle: -Math.PI * 0.5, cardinal: true },
  { label: 'NW', angle: -Math.PI * 0.25, cardinal: false },
];

const CONTROLS_BY_VESSEL: Record<BodySpecies, string> = {
  echo: '<span><b>WASD</b> Move</span><span><b>Shift</b> Sprint</span><span><b>Space</b> Float</span><span><b>E</b> Possess</span>',
  fox: '<span><b>WASD</b> Move</span><span><b>Shift</b> Sprint</span><span><b>Space</b> Jump</span><span><b>E</b> Possess</span><span><b>Q</b> Exit</span>',
  human: '<span><b>WASD</b> Move</span><span><b>Shift</b> Sprint</span><span><b>Space</b> Jump</span><span><b>E</b> Possess</span><span><b>Q</b> Exit</span>',
  stoneback: '<span><b>WASD</b> Move</span><span><b>Shift</b> Charge</span><span><b>F</b> Smash</span><span><b>E</b> Possess</span><span><b>Q</b> Exit</span>',
  car: '<span><b>W/S</b> Drive/Rev</span><span><b>A/D</b> Steer</span><span><b>Space</b> Handbrake</span><span><b>Shift</b> Boost</span><span><b>Q</b> Exit</span>',
  motorcycle: '<span><b>W/S</b> Throttle/Brake</span><span><b>A/D</b> Lean</span><span><b>Space</b> E-Brake</span><span><b>Shift</b> Boost</span><span><b>Q</b> Exit</span>',
  drone: '<span><b>WASD</b> Fly</span><span><b>Space/Ctrl</b> Up/Down</span><span><b>Wheel</b> Zoom</span><span><b>F</b> Scan</span><span><b>Q</b> Exit</span>',
  bird: '<span><b>W/S</b> Speed</span><span><b>A/D</b> Bank</span><span><b>Space</b> Flap</span><span><b>Ctrl</b> Dive</span><span><b>F</b> Vision</span><span><b>Q</b> Exit</span>',
};

export class GameUI {
  private mainMenu = document.getElementById('main-menu')!;
  private hud = document.getElementById('hud')!;
  private screenAura = document.getElementById('screen-aura')!;
  private pauseModal = document.getElementById('pause-modal')!;
  private settingsModal = document.getElementById('settings-modal')!;
  private creditsModal = document.getElementById('credits-modal')!;
  private victoryModal = document.getElementById('victory-modal')!;

  private btnContinue = document.getElementById('btn-continue')!;
  private btnHudMute = document.getElementById('btn-hud-mute')!;
  private hudStageTag = document.getElementById('hud-stage-tag')!;
  private hudObjective = document.getElementById('hud-objective')!;
  private compassTrack = document.getElementById('compass-track')!;
  private reticle = document.getElementById('reticle')!;
  private contextPrompt = document.getElementById('context-prompt')!;
  private promptKey = document.getElementById('prompt-key')!;
  private promptText = document.getElementById('prompt-text')!;
  private toastEl = document.getElementById('toast-msg')!;
  private vesselIcon = document.getElementById('vessel-icon')!;
  private vesselStateTag = document.getElementById('vessel-state-tag')!;
  private vesselName = document.getElementById('vessel-name')!;
  private vesselTelemetry = document.getElementById('vessel-telemetry')!;
  private abilityName = document.getElementById('ability-name')!;
  private abilitySub = document.getElementById('ability-sub')!;
  private abilityCdFill = document.getElementById('ability-cd-fill')!;
  private controlsStrip = document.getElementById('controls-strip')!;
  private statTime = document.getElementById('stat-time')!;
  private statPossessions = document.getElementById('stat-possessions')!;

  // Settings inputs
  private setMaster = document.getElementById('set-master') as HTMLInputElement;
  private setMusic = document.getElementById('set-music') as HTMLInputElement;
  private setSfx = document.getElementById('set-sfx') as HTMLInputElement;
  private setSens = document.getElementById('set-sens') as HTMLInputElement;
  private setInvert = document.getElementById('set-invert') as HTMLInputElement;

  private compassTicks: Array<{ el: HTMLSpanElement; angle: number }> = [];
  private compassMarker: HTMLDivElement;
  private toastTimer = 0;
  private settings: GameSettings;
  private settingsReturnToPause = false;

  constructor(settings: GameSettings, handlers: UIHandlers) {
    this.settings = { ...settings };

    for (const pt of COMPASS_POINTS) {
      const el = document.createElement('span');
      el.className = pt.cardinal ? 'compass-tick cardinal' : 'compass-tick';
      el.textContent = pt.label;
      this.compassTrack.appendChild(el);
      this.compassTicks.push({ el, angle: pt.angle });
    }
    this.compassMarker = document.createElement('div');
    this.compassMarker.className = 'compass-marker';
    this.compassTrack.appendChild(this.compassMarker);

    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      const hint = document.getElementById('menu-controls-hint');
      if (hint) {
        hint.textContent = 'Left Pad Move • Drag to Look • Touch Buttons to Possess, Exit & Use Abilities';
      }
    }

    const newGameButton = document.getElementById('btn-new-game');
    let lastNewGameActivation = 0;
    const activateNewGame = (event: Event) => {
      const now = Date.now();
      // Touch browsers may emit pointerup/touchend and a synthetic click for one tap.
      // Debounce those equivalent events so a single tap starts exactly one new game.
      if (now - lastNewGameActivation < 500) return;
      lastNewGameActivation = now;
      if (event.type !== 'click') event.preventDefault();
      handlers.onNewGame();
    };
    newGameButton?.addEventListener('click', activateNewGame);
    newGameButton?.addEventListener('pointerup', (event: PointerEvent) => {
      if (event.pointerType === 'touch') activateNewGame(event);
    });
    newGameButton?.addEventListener('touchend', activateNewGame, { passive: false });
    this.btnContinue.addEventListener('click', () => handlers.onContinue());
    document.getElementById('btn-settings')?.addEventListener('click', () => {
      this.settingsReturnToPause = false;
      this.settingsModal.classList.add('open');
    });
    document.getElementById('btn-credits')?.addEventListener('click', () => {
      this.creditsModal.classList.add('open');
    });
    document.getElementById('btn-credits-close')?.addEventListener('click', () => {
      this.creditsModal.classList.remove('open');
    });

    document.getElementById('btn-resume')?.addEventListener('click', () => handlers.onResume());
    document.getElementById('btn-restart')?.addEventListener('click', () => handlers.onRestart());
    document.getElementById('btn-pause-settings')?.addEventListener('click', () => {
      this.settingsReturnToPause = true;
      this.pauseModal.classList.remove('open');
      this.settingsModal.classList.add('open');
    });
    document.getElementById('btn-main-menu')?.addEventListener('click', () => handlers.onMainMenu());

    document.getElementById('btn-hud-pause')?.addEventListener('click', () => handlers.onPauseClick());
    this.btnHudMute.addEventListener('click', () => handlers.onMuteToggle());

    document.getElementById('btn-play-again')?.addEventListener('click', () => handlers.onRestart());
    document.getElementById('btn-victory-menu')?.addEventListener('click', () => handlers.onMainMenu());

    this.syncSettingsInputs(settings);
    const emitSettings = () => {
      this.settings = {
        ...this.settings,
        masterVolume: parseFloat(this.setMaster.value),
        musicVolume: parseFloat(this.setMusic.value),
        sfxVolume: parseFloat(this.setSfx.value),
        sensitivity: parseFloat(this.setSens.value),
        invertY: this.setInvert.checked,
      };
      handlers.onSettingsChange({ ...this.settings });
    };
    this.setMaster.addEventListener('input', emitSettings);
    this.setMusic.addEventListener('input', emitSettings);
    this.setSfx.addEventListener('input', emitSettings);
    this.setSens.addEventListener('input', emitSettings);
    this.setInvert.addEventListener('change', emitSettings);
    document.getElementById('btn-settings-close')?.addEventListener('click', () => {
      this.settingsModal.classList.remove('open');
      if (this.settingsReturnToPause) {
        this.pauseModal.classList.add('open');
      }
    });
  }

  public syncSettingsInputs(settings: GameSettings): void {
    this.settings = { ...settings };
    this.setMaster.value = String(settings.masterVolume);
    this.setMusic.value = String(settings.musicVolume);
    this.setSfx.value = String(settings.sfxVolume);
    this.setSens.value = String(settings.sensitivity);
    this.setInvert.checked = settings.invertY;
    this.btnHudMute.textContent = settings.muted ? 'MUTE' : 'SFX';
  }

  public setHasSave(hasSave: boolean): void {
    this.btnContinue.classList.toggle('hidden', !hasSave);
  }

  public setScreen(screen: GameScreen): void {
    this.mainMenu.classList.toggle('hidden', screen !== 'title');
    this.hud.classList.toggle('visible', screen === 'playing');
    this.pauseModal.classList.toggle('open', screen === 'paused');
    this.victoryModal.classList.toggle('open', screen === 'gameover');
    if (screen !== 'paused') {
      this.settingsModal.classList.remove('open');
    }
    if (screen !== 'title') {
      this.creditsModal.classList.remove('open');
    }
  }

  public updateBody(body: BodySpecies): void {
    const cfg = BODY_CONFIGS[body];
    this.vesselIcon.innerHTML = cfg.iconSvg;
    this.vesselStateTag.textContent = cfg.speciesTag;
    this.vesselName.textContent = cfg.name;
    this.abilityName.textContent = cfg.abilityName;
    this.abilitySub.textContent = cfg.abilityDesc;
    this.controlsStrip.innerHTML = CONTROLS_BY_VESSEL[body];

    const showTel = body === 'car' || body === 'motorcycle' || body === 'drone' || body === 'bird';
    this.vesselTelemetry.classList.toggle('visible', showTel);
    if (!showTel) this.vesselTelemetry.innerHTML = '';
  }

  public updateTelemetry(body: BodySpecies, tel: VesselTelemetry): void {
    if (body === 'car' || body === 'motorcycle') {
      const boostBadge = tel.boosting ? ' <span class="tel-accent">BOOST</span>' : '';
      const brakeBadge = tel.braking ? ' <span class="tel-warn">BRAKE</span>' : '';
      this.vesselTelemetry.innerHTML = `<span class="tel-val">${tel.speedKmh}</span> <span class="tel-unit">KM/H</span>${boostBadge}${brakeBadge}`;
    } else if (body === 'drone') {
      const zoomStr = tel.zoomLevel > 1.05 ? ` · <b>${tel.zoomLevel.toFixed(1)}x</b>` : '';
      this.vesselTelemetry.innerHTML = `<span class="tel-unit">ALT</span> <span class="tel-val">${tel.altitude.toFixed(1)}m</span> · <span class="tel-unit">BAT</span> <span class="tel-val">${tel.battery}%</span>${zoomStr}`;
    } else if (body === 'bird') {
      this.vesselTelemetry.innerHTML = `<span class="tel-accent">${tel.flightMode}</span> · <span class="tel-unit">ALT</span> <span class="tel-val">${tel.altitude.toFixed(1)}m</span> · <span class="tel-unit">STM</span> <span class="tel-val">${tel.stamina}%</span>`;
    }
  }

  public updateAura(body: BodySpecies, scentActive: boolean, visionActive = false): void {
    this.screenAura.classList.toggle('scent-mode', scentActive);
    this.screenAura.classList.toggle('vision-mode', !scentActive && visionActive);
    this.screenAura.classList.toggle('echo-mode', !scentActive && !visionActive && body === 'echo');
  }

  public updateStage(stage: MissionStage): void {
    const info = STAGE_INFO[stage];
    this.hudStageTag.textContent = info.tag;
    this.hudObjective.textContent = info.text;
  }

  public updateAbilityCooldown(readyFraction: number): void {
    this.abilityCdFill.style.width = `${Math.max(0, Math.min(100, readyFraction * 100))}%`;
  }

  public setContextPrompt(key: string | null, text: string | null): void {
    if (key && text) {
      this.promptKey.textContent = key;
      this.promptText.textContent = text;
      this.contextPrompt.classList.add('visible');
      this.reticle.classList.add('locked');
    } else {
      this.contextPrompt.classList.remove('visible');
      this.reticle.classList.remove('locked');
    }
  }

  public showToast(message: string, duration = 3.0): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    this.toastTimer = duration;
  }

  public updateToast(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
      }
    }
  }

  public updateCompass(cameraYaw: number, objectiveWorldAngle: number): void {
    const heading = -cameraYaw;
    const fovSpan = Math.PI * 0.72;

    const wrap = (a: number) => {
      let r = a;
      while (r > Math.PI) r -= Math.PI * 2;
      while (r < -Math.PI) r += Math.PI * 2;
      return r;
    };

    for (const t of this.compassTicks) {
      const diff = wrap(t.angle - heading);
      if (Math.abs(diff) > fovSpan * 0.55) {
        t.el.style.display = 'none';
      } else {
        t.el.style.display = 'block';
        const pct = 50 + (diff / fovSpan) * 100;
        t.el.style.left = `${pct}%`;
      }
    }

    const objDiff = wrap(objectiveWorldAngle - heading);
    const clampedPct = Math.max(6, Math.min(94, 50 + (objDiff / fovSpan) * 100));
    this.compassMarker.style.left = `${clampedPct}%`;
  }

  public showVictory(elapsedSeconds: number, possessions: number): void {
    const mins = Math.floor(elapsedSeconds / 60);
    const secs = Math.floor(elapsedSeconds % 60);
    this.statTime.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.statPossessions.textContent = String(Math.max(3, possessions));
    this.setScreen('gameover');
  }
}
