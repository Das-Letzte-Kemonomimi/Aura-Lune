/**
 * Analog noise on top of the music, synthesised with Web Audio: the groove noise, motor rumble and
 * dust crackle of a record, or the hiss of a tape. It fades in and out with playback.
 */
import { parseJsonObject } from './json';
import { addLfo, createBrownNoiseBuffer, createFilter, createGain, createPinkNoiseBuffer, playBuffer } from './soundscape/noise';
import { clamp01 } from './volumeCurve';

export type AnalogNoiseMode = 'vinyl' | 'tape';

export interface VinylSimConfig {
  readonly enabled: boolean;
  readonly mode: AnalogNoiseMode;
  /** 0..1 */
  readonly intensity: number;
  /** Silent while playback is paused. */
  readonly autoSync: boolean;
}

const STORAGE_KEY = 'auralune_vinyl_sim_config_v1';
const DEFAULT_CONFIG: VinylSimConfig = { enabled: false, mode: 'vinyl', intensity: 0.25, autoSync: true };

/** Turns per second of the record. */
const ROTATION_HZ: Record<33 | 45, number> = { 33: 0.555, 45: 0.75 };

/** Length of one dust crackle impulse (s). */
const CRACKLE_SECONDS = 0.006;
/** Pre-generated crackle impulse shapes, reused for every crackle. */
const CRACKLE_VARIANTS = 6;
/** Time constant of the fade in and out (s). */
const FADE_TAU = 0.08;
/** After ~6 time constants the noise is inaudible and the context can sleep. */
const SUSPEND_AFTER_FADE_MS = 500;

interface AudioGraph {
  ctx: AudioContext;
  master: GainNode;
  /** The steady sounds. Each is heard in its own mode only, at `level` times the intensity. */
  layers: { mode: AnalogNoiseMode; level: number; out: GainNode }[];
  rotation: OscillatorNode;
  /** One filter and gain for all crackles, so a crackle only creates its source. */
  crackle: { buffers: AudioBuffer[]; filter: BiquadFilterNode; gain: GainNode };
}

function readConfig(): VinylSimConfig {
  try {
    const saved = parseJsonObject(localStorage.getItem(STORAGE_KEY));
    if (!saved) return DEFAULT_CONFIG;
    return {
      enabled: saved.enabled === true,
      mode: saved.mode === 'tape' ? 'tape' : 'vinyl',
      intensity: typeof saved.intensity === 'number' ? clamp01(saved.intensity) : DEFAULT_CONFIG.intensity,
      autoSync: saved.autoSync !== false,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

/** Impulses of slightly different length; each crackle adds its own loudness and polarity. */
function createCrackleBuffers(ctx: AudioContext): AudioBuffer[] {
  const frames = Math.max(1, Math.floor(ctx.sampleRate * CRACKLE_SECONDS));
  return Array.from({ length: CRACKLE_VARIANTS }, (_, variant) => {
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const decay = 5 + (variant / (CRACKLE_VARIANTS - 1)) * 2; // 5..7 samples
    for (let i = 0; i < frames; i++) data[i] = Math.exp(-i / decay);
    return buffer;
  });
}

function createGraph(rpm: 33 | 45): AudioGraph | null {
  if (typeof window.AudioContext !== 'function') return null;
  const ctx = new window.AudioContext();
  const master = createGain(ctx, 0);
  master.connect(ctx.destination);

  const addLayer = (mode: AnalogNoiseMode, level: number, buffer: AudioBuffer, chain: AudioNode[]) => {
    const out = createGain(ctx, 0);
    playBuffer(ctx, buffer, [...chain, out, master], true);
    return { mode, level, out };
  };
  // The groove noise swells once per turn of the record.
  const swell = createGain(ctx, 0.15);
  const rotation = addLfo(ctx, swell.gain, ROTATION_HZ[rpm], 0.04);

  const filter = createFilter(ctx, 'bandpass', 2400, 4);
  const gain = createGain(ctx, 0);
  filter.connect(gain);
  gain.connect(master);

  return {
    ctx,
    master,
    layers: [
      addLayer('vinyl', 0.35, createPinkNoiseBuffer(ctx, 5), [createFilter(ctx, 'highpass', 2800), swell]),
      addLayer('vinyl', 0.22, createBrownNoiseBuffer(ctx, 4, 2.8), [createFilter(ctx, 'lowpass', 65)]),
      addLayer('tape', 0.4, createPinkNoiseBuffer(ctx, 6), [
        createFilter(ctx, 'highpass', 450),
        createFilter(ctx, 'lowpass', 7200),
      ]),
    ],
    rotation,
    crackle: { buffers: createCrackleBuffers(ctx), filter, gain },
  };
}

/** One crackle with a random loudness and polarity (a negative gain inverts it), now and then a loud pop. */
function playCrackle({ ctx, crackle: { buffers, filter, gain } }: AudioGraph, intensity: number) {
  const amp = (Math.random() > 0.92 ? 0.35 : 0.12) * (Math.random() * 2 - 1) * intensity;
  // Crackles are ≥ 25 ms apart and last 6 ms, so retuning the shared nodes never affects a sounding one.
  filter.frequency.setValueAtTime(2400 + Math.random() * 3200, ctx.currentTime);
  gain.gain.setValueAtTime(0.22 * amp, ctx.currentTime);

  const source = ctx.createBufferSource();
  source.buffer = buffers[Math.floor(Math.random() * buffers.length)];
  source.connect(filter);
  source.start();
}

class VinylSimulatorEngine {
  private graph: AudioGraph | null = null;
  private crackleTimer: number | undefined;
  private suspendTimer: number | undefined;
  private isPlayerPlaying = false;
  private rpm: 33 | 45 = 33;
  /** Replaced, never changed in place: React subscribers compare it by identity. */
  private config = readConfig();
  private readonly listeners = new Set<(config: VinylSimConfig) => void>();

  public subscribe(listener: (config: VinylSimConfig) => void): () => void {
    this.listeners.add(listener);
    listener(this.config);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getConfig(): VinylSimConfig {
    return this.config;
  }

  private change(patch: Partial<VinylSimConfig>) {
    this.config = { ...this.config, ...patch };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
    } catch {
      // Without storage the choice lasts until the app closes.
    }
    for (const listener of this.listeners) listener(this.config);
    this.updateSound();
  }

  public setEnabled(enabled: boolean) {
    this.change({ enabled });
  }

  public setMode(mode: AnalogNoiseMode) {
    this.change({ mode });
  }

  public setIntensity(intensity: number) {
    this.change({ intensity: clamp01(intensity) });
  }

  public setAutoSync(autoSync: boolean) {
    this.change({ autoSync });
  }

  public setRpm(rpm: 33 | 45) {
    this.rpm = rpm;
    this.graph?.rotation.frequency.setValueAtTime(ROTATION_HZ[rpm], this.graph.ctx.currentTime);
  }

  public setPlaybackState(isPlaying: boolean) {
    this.isPlayerPlaying = isPlaying;
    this.updateSound();
  }

  private updateSound() {
    const { enabled, mode, intensity, autoSync } = this.config;
    const isAudible = enabled && (!autoSync || this.isPlayerPlaying);
    if (isAudible) this.graph ??= createGraph(this.rpm);
    if (!this.graph) return;

    const { ctx, master, layers } = this.graph;
    window.clearTimeout(this.suspendTimer);
    master.gain.setTargetAtTime(isAudible ? 1 : 0.0001, ctx.currentTime, FADE_TAU);
    for (const layer of layers) {
      layer.out.gain.setTargetAtTime(layer.mode === mode ? intensity * layer.level : 0, ctx.currentTime, 0.05);
    }

    if (!isAudible || mode !== 'vinyl') {
      window.clearTimeout(this.crackleTimer);
      this.crackleTimer = undefined;
    } else if (this.crackleTimer === undefined) {
      this.scheduleCrackle(this.graph);
    }

    if (isAudible) {
      // Asked for even when it seems to run: a `suspend()` from a moment ago may still be on its way.
      void ctx.resume();
    } else {
      // Silence would still cost the audio thread time.
      this.suspendTimer = window.setTimeout(() => void ctx.suspend(), SUSPEND_AFTER_FADE_MS);
    }
  }

  /** The stronger the noise, the closer the crackles. */
  private scheduleCrackle(graph: AudioGraph) {
    const delay = Math.max(25, (50 + Math.random() * 250) * (1.2 - this.config.intensity * 0.7));
    this.crackleTimer = window.setTimeout(() => {
      if (this.config.intensity > 0.01) playCrackle(graph, this.config.intensity);
      this.scheduleCrackle(graph);
    }, delay);
  }
}

export const vinylSimulator = new VinylSimulatorEngine();
