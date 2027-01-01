/** Key and tempo of a track; mirrors `audio_engine::analysis::TrackKeyBpm`. `manual` exists only in the UI. */
export interface TrackKeyBpm {
  bpm: number;
  /** E.g. "A min". */
  key_name: string;
  /** E.g. "8A". */
  camelot: string;
  /** 0 = C … 11 = B. */
  base_key_index: number;
  is_minor: boolean;
  source: 'tag' | 'acoustic' | 'database' | 'manual';
}

export interface ChordSegment {
  start_ms: number;
  end_ms: number;
  chord: string;
  root_note: string;
  quality: string;
  bass_note?: string;
  confidence: number;
  beat: number;
  bar: number;
}

export interface BeatPoint {
  time_ms: number;
  beat_number: number;
  is_downbeat: boolean;
}

export interface TrackChordsData {
  track_id: number;
  file_hash: string;
  bpm: number;
  key: string;
  camelot: string;
  beat_grid: BeatPoint[];
  chords: ChordSegment[];
  analyzer_version: string;
}

export interface DetectedNote {
  onset_ms: number;
  duration_ms: number;
  midi_pitch: number;
  pitch_name: string;
  cents_offset: number;
  velocity: number;
  stem?: string;
}

export interface TrackTranscriptionData {
  track_id: number;
  file_hash: string;
  notes: DetectedNote[];
  bpm: number;
  analyzer_version: string;
}

export interface StemSeparationData {
  track_id: number;
  file_hash: string;
  model_name: string;
  stems_dir: string;
  vocals_path: string;
  drums_path: string;
  bass_path: string;
  other_path: string;
  piano_path?: string;
  guitar_path?: string;
}

export interface StemMixerState {
  enabled: boolean;
  vocals_volume: number;
  drums_volume: number;
  bass_volume: number;
  other_volume: number;
  piano_volume: number;
  guitar_volume: number;
  vocals_mute: boolean;
  drums_mute: boolean;
  bass_mute: boolean;
  other_mute: boolean;
  piano_mute: boolean;
  guitar_mute: boolean;
  solo_stem?: string;
  karaoke_mode: boolean;
}

export interface AiModelInfo {
  id: string;
  name: string;
  task_type: string;
  file_path: string;
  file_size: number;
  sha256: string;
  license: string;
  /** Missing for a retired model, which can only be deleted. */
  download_url?: string | null;
  is_installed: boolean;
  description: string;
  /** Further files downloaded with the model, such as a tokenizer vocabulary. */
  companions?: { file_size: number }[];
}

/** Mirrors `domain::AnalysisCapabilities`. */
export interface AnalysisCapabilities {
  gpu_available: boolean;
  /** Name of the GPU backend, or `CPU`. */
  acceleration_provider: string;
  models: AiModelInfo[];
}

export type StemQualityTier = 'high_quality' | 'experimental' | 'dsp_fallback' | 'unavailable';
export type StemProjectStatus = 'queued' | 'separating' | 'ready' | 'failed';

export interface StemChannel {
  id: string;
  name: string;
  parent_stem?: string;
  file_path: string;
  color_hex: string;
  quality_tier: StemQualityTier;
  volume: number; // 0.0 .. 1.0 (default 0.75 = 0 dB)
  pan: number;    // -1.0 .. +1.0
  mute: boolean;
  solo: boolean;
}

export interface ChannelMixSetting {
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
}

export interface StemProjectMix {
  id?: number;
  project_id: number;
  name: string;
  is_default: boolean;
  channels: Record<string, ChannelMixSetting>;
  master_volume: number;
  updated_at: string;
}

export interface StemProject {
  id: number;
  track_id: number;
  track_hash: string;
  title: string;
  artist: string;
  album: string;
  cover_uri?: string;
  status: StemProjectStatus;
  progress: number;
  model_name: string;
  disk_size_bytes: number;
  channels: StemChannel[];
  active_mix_name?: string;
  created_at: string;
  updated_at: string;
}

export interface ModelPackInfo {
  id: string;
  name: string;
  description: string;
  category: string;
  unlocked_stems: string[];
  model_files: string[];
  total_size_bytes: number;
  license: string;
  source_url: string;
  sha256: string;
  is_installed: boolean;
  gpu_recommended: boolean;
  speed_estimate_sec_per_min: number;
}

function sliderToLinearGain(slider: number): number {
  const v = Math.max(0.0, Math.min(1.0, slider));
  if (v <= 0.0001) return 0.0;
  if (v <= 0.75) {
    const norm = v / 0.75;
    return Math.pow(norm, 2.0);
  }
  return 1.0 + (v - 0.75) / 0.25;
}

export function sliderToDb(slider: number): number {
  const gain = sliderToLinearGain(slider);
  if (gain <= 0.00001) return -100.0;
  return 20.0 * Math.log10(gain);
}

/** The playing Stem Project's mix as heard; mirrors `StemProjectLiveMix` in the host. */
export interface StemProjectLiveMix {
  channels: StemChannel[];
  master_volume: number;
}

export interface StemProjectProgressPayload {
  project_id: number;
  progress: number;
  message: string;
  status: StemProjectStatus;
}

/** Per-bucket FFT spectral band energies `[low, mid, high]` normalised to `0..1`. */
export type SpectralBandTriple = [number, number, number];

export interface TrackWaveformData {
  track_id: number | null;
  sample_count: number;
  peaks: number[];
  bands: SpectralBandTriple[];
  analyzer_version: string;
}



/** Progress of the background tempo and key analysis. */
export interface TempoAnalysisStatus {
  enabled: boolean;
  running: boolean;
  analysed: number;
  /** Tracks without a clear tempo or key. */
  unclear: number;
  total: number;
}
