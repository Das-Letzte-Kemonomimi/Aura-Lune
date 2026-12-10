/** Backend contracts of `commands/discovery.rs`. */

export interface SongRadio {
  track_count: number;
  /** Whether the songs were matched by sound, not only by their tags. */
  by_sound: boolean;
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
