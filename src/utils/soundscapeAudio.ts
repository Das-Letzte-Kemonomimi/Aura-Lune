/**
 * Background sounds (rain, record crackle, campfire, wind chimes, café), synthesised with Web Audio:
 * no audio files are needed. The sound of each layer is in `soundscape/synthesis.ts`.
 */
import type { AmbienceMode } from '../components/player/ambienceModes';
import { isRecord, parseJsonObject } from './json';
import { createGain } from './soundscape/noise';
import {
  DEFAULT_SOUNDSCAPE_VOLUMES,
  type SoundscapeChannel,
  type SoundscapePreset,
  type SoundscapeVolumes,
} from './soundscape/presets';
import { SOUNDSCAPE_LAYERS } from './soundscape/synthesis';
import { clamp01 } from './volumeCurve';

export { SOUNDSCAPE_PRESETS, type SoundscapePreset, type SoundscapeVolumes } from './soundscape/presets';

const SETTINGS_KEY = 'auralune_soundscape_settings';
const AUTO_SYNC_KEY = 'auralune_soundscape_autosync';

const CHANNELS: readonly SoundscapeChannel[] = ['rain', 'vinyl', 'campfire', 'wind_chimes', 'cafe_brown'];

/** The sounds that go with a particle effect; the other layers stay as they are. */
const AMBIENCE_SOUNDS: Partial<Record<AmbienceMode, Partial<Record<SoundscapeChannel, number>>>> = {
  neon_rain: { rain: 0.65, wind_chimes: 0.1 },
  sakura: { wind_chimes: 0.7, rain: 0.1 },
  embers: { campfire: 0.75, vinyl: 0.25 },
  snow: { wind_chimes: 0.4, cafe_brown: 0.4 },
  matrix_rain: { rain: 0.5, vinyl: 0.3 },
  momiji: { wind_chimes: 0.5, campfire: 0.3 },
  rain: { rain: 0.7 },
  lanterns: { wind_chimes: 0.5, campfire: 0.2 },
  feathers: { wind_chimes: 0.3 },
  aurora: { wind_chimes: 0.3 },
};

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
  channels: Record<SoundscapeChannel, GainNode>;
}

class SoundscapeEngine {
  private graph: AudioGraph | null = null;
  private isRunning = false;
  private isMuted = false;
  private volumes: SoundscapeVolumes = { ...DEFAULT_SOUNDSCAPE_VOLUMES };
  /** One pending short sound (drop, crackle, pop, chime) per layer. */
  private readonly eventTimers = new Map<SoundscapeChannel, number>();

  constructor() {
    const saved = this.readSaved(SETTINGS_KEY, parseJsonObject);
    if (!saved) return;
    this.isMuted = saved.isMuted === true;
    if (!isRecord(saved.volumes)) return;
    for (const key of ['master', ...CHANNELS] as const) {
      const volume = saved.volumes[key];
      if (typeof volume === 'number') this.volumes[key] = clamp01(volume);
    }
  }

  private readSaved<T>(key: string, parse: (text: string | null) => T): T | null {
    try {
      return parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  }

  private save(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch (e: unknown) {
      console.warn('Failed to remember the soundscape settings:', e);
    }
  }

  private createGraph(): AudioGraph | null {
    if (typeof window.AudioContext !== 'function') return null;
    const ctx = new window.AudioContext();
    const master = createGain(ctx, this.masterGain());
    master.connect(ctx.destination);
    const startLayer = (channel: SoundscapeChannel): GainNode => {
      const out = createGain(ctx, this.volumes[channel]);
      out.connect(master);
      SOUNDSCAPE_LAYERS[channel].start(ctx, out);
      return out;
    };
    return {
      ctx,
      master,
      channels: {
        rain: startLayer('rain'),
        vinyl: startLayer('vinyl'),
        campfire: startLayer('campfire'),
        wind_chimes: startLayer('wind_chimes'),
        cafe_brown: startLayer('cafe_brown'),
      },
    };
  }

  private masterGain(): number {
    return this.isMuted ? 0 : this.volumes.master;
  }

  private scheduleEvent(graph: AudioGraph, channel: SoundscapeChannel) {
    const { event } = SOUNDSCAPE_LAYERS[channel];
    if (!event) return;
    const timer = window.setTimeout(() => {
      const volume = this.volumes[channel];
      if (volume > 0.01) event.play(graph.ctx, graph.channels[channel], volume);
      this.scheduleEvent(graph, channel);
    }, event.minGapMs + Math.random() * event.spreadMs);
    this.eventTimers.set(channel, timer);
  }

  private start() {
    this.graph ??= this.createGraph();
    if (!this.graph) return;
    // Asked for even when it seems to run: a `suspend()` from a moment ago may still be on its way.
    void this.graph.ctx.resume();
    if (this.isRunning) return;
    this.isRunning = true;
    for (const channel of CHANNELS) this.scheduleEvent(this.graph, channel);
  }

  public stop() {
    this.isRunning = false;
    for (const timer of this.eventTimers.values()) window.clearTimeout(timer);
    this.eventTimers.clear();
    void this.graph?.ctx.suspend();
  }

  /** Moves the sound to the current volumes, sleeps while nothing is audible, and saves. */
  private commit(fadeSeconds = 0.03) {
    if (this.graph) {
      const { ctx, master, channels } = this.graph;
      master.gain.setTargetAtTime(this.masterGain(), ctx.currentTime, fadeSeconds);
      for (const channel of CHANNELS) {
        channels[channel].gain.setTargetAtTime(this.volumes[channel], ctx.currentTime, fadeSeconds);
      }
    }
    if (this.isSoundscapeActive()) this.start();
    else if (this.isRunning) this.stop();
    this.save(SETTINGS_KEY, JSON.stringify({ volumes: this.volumes, isMuted: this.isMuted }));
  }

  public isSoundscapeActive(): boolean {
    const layers = CHANNELS.reduce((sum, channel) => sum + this.volumes[channel], 0);
    return !this.isMuted && layers > 0.05 && this.volumes.master > 0.05;
  }

  public setMasterVolume(volume: number) {
    this.volumes.master = clamp01(volume);
    this.commit();
  }

  public setChannelVolume(channel: SoundscapeChannel, volume: number) {
    this.volumes[channel] = clamp01(volume);
    this.commit();
  }

  /**
   * Master on/off switch. Off silences and suspends every layer; the per-layer mix is left
   * untouched, so switching back on restores it exactly. Persisted with the other settings.
   */
  public setEnabled(enabled: boolean) {
    this.isMuted = !enabled;
    this.commit();
  }

  public applyPreset(preset: SoundscapePreset) {
    this.volumes = { ...preset.volumes };
    this.isMuted = false;
    this.commit(0.05);
  }

  /** Lets the sounds follow the particle effect, if the listener switched that on. */
  public syncWithVisualAmbience(mode: AmbienceMode) {
    const sounds = AMBIENCE_SOUNDS[mode];
    if (!sounds || !this.isAutoSyncEnabled()) return;
    Object.assign(this.volumes, sounds);
    this.commit();
  }

  public isAutoSyncEnabled(): boolean {
    return this.readSaved(AUTO_SYNC_KEY, (text) => text === 'true') ?? false;
  }

  public setAutoSyncEnabled(enabled: boolean) {
    this.save(AUTO_SYNC_KEY, String(enabled));
  }

  public getVolumes(): SoundscapeVolumes {
    return { ...this.volumes };
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }
}

export const soundscapeEngine = new SoundscapeEngine();
