/**
 * Auralune Soundscape Audio Engine — Web Audio API Procedural Synthesizer
 * 
 * Synthesizes 5 organic, seamless lofi ambient layers without requiring external audio assets:
 * 1. Gentle Rain (rain with varying pink noise and drops)
 * 2. Vinyl Crackle (warm record crackle and needle noise)
 * 3. Campfire & Embers (a crackling campfire with a warm resonance)
 * 4. Wind & Japanese Chimes (wind with gentle Furin wind chimes in a pentatonic scale)
 * 5. Warm Cafe / Brown Noise (soothing, deep brown noise)
 */


import {
  DEFAULT_SOUNDSCAPE_VOLUMES,
  type SoundscapePreset,
  type SoundscapeVolumes,
} from './soundscape/presets';
import {
  playCampfireSpark,
  playDropletClick,
  playVinylCrackle,
  playWindChimeTing,
  startCafeBrown,
  startCampfire,
  startRain,
  startVinyl,
  startWindChimes,
} from './soundscape/synthesis';

export {
  DEFAULT_SOUNDSCAPE_VOLUMES,
  SOUNDSCAPE_PRESETS,
  type SoundscapePreset,
  type SoundscapeVolumes,
} from './soundscape/presets';

const AUTO_SYNC_KEY = 'auralune_soundscape_autosync';

class SoundscapeEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Gain channels
  private gainRain: GainNode | null = null;
  private gainVinyl: GainNode | null = null;
  private gainCampfire: GainNode | null = null;
  private gainWindChimes: GainNode | null = null;
  private gainCafeBrown: GainNode | null = null;

  // State and timers
  private isRunning = false;
  private isMuted = false;
  private dropletTimer: number | null = null;
  private vinylClickTimer: number | null = null;
  private campfirePopTimer: number | null = null;
  private chimesTimer: number | null = null;

  private volumes: SoundscapeVolumes = { ...DEFAULT_SOUNDSCAPE_VOLUMES };

  constructor() {
    this.loadSettings();
  }

  private loadSettings() {
    try {
      const saved = localStorage.getItem('auralune_soundscape_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.volumes) {
          this.volumes = { ...DEFAULT_SOUNDSCAPE_VOLUMES, ...parsed.volumes };
        }
        if (typeof parsed.isMuted === 'boolean') {
          this.isMuted = parsed.isMuted;
        }
      }
    } catch {
      // Ignore parse errors
    }
  }

  public saveSettings() {
    try {
      localStorage.setItem(
        'auralune_soundscape_settings',
        JSON.stringify({
          volumes: this.volumes,
          isMuted: this.isMuted,
        })
      );
    } catch {
      // Ignore errors
    }
  }

  private initContext() {
    if (this.ctx) return;
    if (typeof window.AudioContext !== 'function') return;

    this.ctx = new window.AudioContext();

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(this.isMuted ? 0 : this.volumes.master, this.ctx.currentTime);
    this.masterGain.connect(this.ctx.destination);

    // 1. Rain channel
    this.gainRain = this.ctx.createGain();
    this.gainRain.gain.setValueAtTime(this.volumes.rain, this.ctx.currentTime);
    this.gainRain.connect(this.masterGain);

    // 2. Vinyl channel
    this.gainVinyl = this.ctx.createGain();
    this.gainVinyl.gain.setValueAtTime(this.volumes.vinyl, this.ctx.currentTime);
    this.gainVinyl.connect(this.masterGain);

    // 3. Campfire channel
    this.gainCampfire = this.ctx.createGain();
    this.gainCampfire.gain.setValueAtTime(this.volumes.campfire, this.ctx.currentTime);
    this.gainCampfire.connect(this.masterGain);

    // 4. Wind & Chimes channel
    this.gainWindChimes = this.ctx.createGain();
    this.gainWindChimes.gain.setValueAtTime(this.volumes.wind_chimes, this.ctx.currentTime);
    this.gainWindChimes.connect(this.masterGain);

    // 5. Cafe / Brown Noise channel
    this.gainCafeBrown = this.ctx.createGain();
    this.gainCafeBrown.gain.setValueAtTime(this.volumes.cafe_brown, this.ctx.currentTime);
    this.gainCafeBrown.connect(this.masterGain);

    startRain(this.ctx, this.gainRain);
    startVinyl(this.ctx, this.gainVinyl);
    startCampfire(this.ctx, this.gainCampfire);
    startWindChimes(this.ctx, this.gainWindChimes);
    startCafeBrown(this.ctx, this.gainCafeBrown);
  }

  private scheduleDroplet() {
    if (!this.ctx || !this.isRunning) return;
    const delayMs = 120 + Math.random() * 340;
    this.dropletTimer = window.setTimeout(() => {
      this.playDropletClick();
      this.scheduleDroplet();
    }, delayMs);
  }

  private playDropletClick() {
    if (!this.ctx || !this.gainRain || this.volumes.rain <= 0.01 || this.isMuted) return;
    playDropletClick(this.ctx, this.gainRain, this.volumes.rain);
  }

  private scheduleVinylClick() {
    if (!this.ctx || !this.isRunning) return;
    const delayMs = 40 + Math.random() * 180;
    this.vinylClickTimer = window.setTimeout(() => {
      this.playVinylCrackle();
      this.scheduleVinylClick();
    }, delayMs);
  }

  private playVinylCrackle() {
    if (!this.ctx || !this.gainVinyl || this.volumes.vinyl <= 0.01 || this.isMuted) return;
    playVinylCrackle(this.ctx, this.gainVinyl);
  }

  private scheduleCampfirePop() {
    if (!this.ctx || !this.isRunning) return;
    const delayMs = 120 + Math.random() * 550;
    this.campfirePopTimer = window.setTimeout(() => {
      this.playCampfireSpark();
      this.scheduleCampfirePop();
    }, delayMs);
  }

  private playCampfireSpark() {
    if (!this.ctx || !this.gainCampfire || this.volumes.campfire <= 0.01 || this.isMuted) return;
    playCampfireSpark(this.ctx, this.gainCampfire);
  }

  private scheduleChime() {
    if (!this.ctx || !this.isRunning) return;
    const delayMs = 1800 + Math.random() * 3800;
    this.chimesTimer = window.setTimeout(() => {
      this.playWindChimeTing();
      this.scheduleChime();
    }, delayMs);
  }

  private playWindChimeTing() {
    if (!this.ctx || !this.gainWindChimes || this.volumes.wind_chimes <= 0.01 || this.isMuted) return;
    playWindChimeTing(this.ctx, this.gainWindChimes, this.volumes.wind_chimes);
  }

  // --- Public control API ---

  public start() {
    if (this.isRunning) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    this.initContext();
    if (!this.ctx) return;

    this.isRunning = true;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.startEventTimers();
  }

  /** (Re)starts the random one-shot events (drops, crackle, pops, chimes); stop() clears them. */
  private startEventTimers() {
    this.clearEventTimers();
    this.scheduleDroplet();
    this.scheduleVinylClick();
    this.scheduleCampfirePop();
    this.scheduleChime();
  }

  private clearEventTimers() {
    if (this.dropletTimer) window.clearTimeout(this.dropletTimer);
    if (this.vinylClickTimer) window.clearTimeout(this.vinylClickTimer);
    if (this.campfirePopTimer) window.clearTimeout(this.campfirePopTimer);
    if (this.chimesTimer) window.clearTimeout(this.chimesTimer);
    this.dropletTimer = null;
    this.vinylClickTimer = null;
    this.campfirePopTimer = null;
    this.chimesTimer = null;
  }

  public stop() {
    this.isRunning = false;
    this.clearEventTimers();

    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend();
    }
  }

  public isSoundscapeActive(): boolean {
    if (this.isMuted) return false;
    const { rain, vinyl, campfire, wind_chimes, cafe_brown } = this.volumes;
    return (rain + vinyl + campfire + wind_chimes + cafe_brown) > 0.05 && this.volumes.master > 0.05;
  }

  public setMasterVolume(val: number) {
    this.volumes.master = Math.max(0, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.isMuted ? 0 : this.volumes.master, this.ctx.currentTime, 0.03);
    }
    this.checkAutoStart();
    this.saveSettings();
  }

  public setChannelVolume(channel: keyof Omit<SoundscapeVolumes, 'master'>, val: number) {
    this.volumes[channel] = Math.max(0, Math.min(1, val));
    if (!this.ctx) {
      this.checkAutoStart();
      this.saveSettings();
      return;
    }

    const targetGain = this.volumes[channel];
    const now = this.ctx.currentTime;
    switch (channel) {
      case 'rain':
        this.gainRain?.gain.setTargetAtTime(targetGain, now, 0.03);
        break;
      case 'vinyl':
        this.gainVinyl?.gain.setTargetAtTime(targetGain, now, 0.03);
        break;
      case 'campfire':
        this.gainCampfire?.gain.setTargetAtTime(targetGain, now, 0.03);
        break;
      case 'wind_chimes':
        this.gainWindChimes?.gain.setTargetAtTime(targetGain, now, 0.03);
        break;
      case 'cafe_brown':
        this.gainCafeBrown?.gain.setTargetAtTime(targetGain, now, 0.03);
        break;
    }

    this.checkAutoStart();
    this.saveSettings();
  }

  /**
   * Master on/off switch. Off silences and suspends every layer; the per-layer mix is left
   * untouched, so switching back on restores it exactly. Persisted with the other settings.
   */
  public setEnabled(enabled: boolean) {
    this.isMuted = !enabled;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.isMuted ? 0 : this.volumes.master, this.ctx.currentTime, 0.03);
    }
    this.checkAutoStart();
    this.saveSettings();
  }

  public isEnabled(): boolean {
    return !this.isMuted;
  }

  public applyPreset(preset: SoundscapePreset) {
    if (preset.volumes.master !== undefined) this.volumes.master = preset.volumes.master;
    if (preset.volumes.rain !== undefined) this.volumes.rain = preset.volumes.rain;
    if (preset.volumes.vinyl !== undefined) this.volumes.vinyl = preset.volumes.vinyl;
    if (preset.volumes.campfire !== undefined) this.volumes.campfire = preset.volumes.campfire;
    if (preset.volumes.wind_chimes !== undefined) this.volumes.wind_chimes = preset.volumes.wind_chimes;
    if (preset.volumes.cafe_brown !== undefined) this.volumes.cafe_brown = preset.volumes.cafe_brown;

    this.isMuted = false;
    this.start();

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(this.volumes.master, now, 0.05);
      this.gainRain?.gain.setTargetAtTime(this.volumes.rain, now, 0.05);
      this.gainVinyl?.gain.setTargetAtTime(this.volumes.vinyl, now, 0.05);
      this.gainCampfire?.gain.setTargetAtTime(this.volumes.campfire, now, 0.05);
      this.gainWindChimes?.gain.setTargetAtTime(this.volumes.wind_chimes, now, 0.05);
      this.gainCafeBrown?.gain.setTargetAtTime(this.volumes.cafe_brown, now, 0.05);
    }

    this.saveSettings();
  }

  /**
   * Automatic sound adaptation to the selected AnimeAmbienceFX visual mode
   */
  public syncWithVisualAmbience(mode: string) {
    if (!this.isAutoSyncEnabled()) return;

    switch (mode) {
      case 'neon_rain':
        this.setChannelVolume('rain', 0.65);
        this.setChannelVolume('wind_chimes', 0.1);
        break;
      case 'sakura':
        this.setChannelVolume('wind_chimes', 0.7);
        this.setChannelVolume('rain', 0.1);
        break;
      case 'embers':
        this.setChannelVolume('campfire', 0.75);
        this.setChannelVolume('vinyl', 0.25);
        break;
      case 'snow':
        this.setChannelVolume('wind_chimes', 0.4);
        this.setChannelVolume('cafe_brown', 0.4);
        break;
      case 'matrix_rain':
        this.setChannelVolume('rain', 0.5);
        this.setChannelVolume('vinyl', 0.3);
        break;
      case 'momiji':
        this.setChannelVolume('wind_chimes', 0.5);
        this.setChannelVolume('campfire', 0.3);
        break;
      case 'rain':
        this.setChannelVolume('rain', 0.7);
        break;
      case 'lanterns':
        this.setChannelVolume('wind_chimes', 0.5);
        this.setChannelVolume('campfire', 0.2);
        break;
      case 'feathers':
      case 'aurora':
        this.setChannelVolume('wind_chimes', 0.3);
        break;
      default:
        break;
    }
  }

  public isAutoSyncEnabled(): boolean {
    try {
      return localStorage.getItem(AUTO_SYNC_KEY) === 'true';
    } catch {
      return false;
    }
  }

  public setAutoSyncEnabled(enabled: boolean) {
    try {
      localStorage.setItem(AUTO_SYNC_KEY, String(enabled));
    } catch (e: unknown) {
      console.warn('Failed to remember the soundscape auto-sync:', e);
    }
  }

  private checkAutoStart() {
    if (this.isSoundscapeActive() && !this.isRunning) {
      this.start();
    } else if (!this.isSoundscapeActive() && this.isRunning) {
      // The context can be suspended to save CPU when all channels are at zero
      this.stop();
    }
  }

  public getVolumes(): SoundscapeVolumes {
    return { ...this.volumes };
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }
}

export const soundscapeEngine = new SoundscapeEngine();
