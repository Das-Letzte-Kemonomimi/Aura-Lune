// Mirrors `domain::dynamics`: the settings and presets of the Dynamics Studio.

export type SaturatorMode = 'Off' | 'TubeWarmth' | 'TapeSaturation' | 'Overdrive';

export interface CompressorConfig {
  enabled: boolean;
  threshold_db: number;
  ratio: number;
  soft_knee: boolean;
  makeup_gain_db: number;
}

export interface SaturatorConfig {
  enabled: boolean;
  mode: SaturatorMode;
  drive: number;
  warmth: number;
  mix: number;
}

export interface LimiterConfig {
  enabled: boolean;
  ceiling_db: number;
}

export interface DynamicsState {
  compressor: CompressorConfig;
  saturator: SaturatorConfig;
  limiter: LimiterConfig;
}

export interface DynamicsPreset {
  id: string;
  name: string;
  description: string;
  state: DynamicsState;
}
