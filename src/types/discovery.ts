/** Backend contracts of `commands/discovery.rs`. */
import type { QueueItem } from './queue';

export interface SongRadio {
  track_count: number;
  /** Whether the songs were matched by sound, not only by their tags. */
  by_sound: boolean;
  /** Matched by tags because the sound model is not installed. */
  model_missing: boolean;
}

export interface SoundAnalysisStatus {
  model_installed: boolean;
  enabled: boolean;
  running: boolean;
  analysed: number;
  /** Files that could not be decoded. */
  failed: number;
  total: number;
  /** Why the model stopped working, if it did. */
  error: string | null;
}

export interface DescribedPlaylist {
  tracks: QueueItem[];
  /** The parts of the description that became filters, as typed. */
  filters: string[];
  /** Whether the rest of it could be matched by sound. */
  sound: 'used' | 'not_needed' | 'no_model' | 'no_analysis';
}
