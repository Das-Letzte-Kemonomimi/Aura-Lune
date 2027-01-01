import { invoke } from '../api/ipc';
import type { AudioFileReport } from '../types/audioReport';
import { useRemote } from './useRemote';

/**
 * The measurements of the file at `path`, or of nothing while it is `null`. Starts over when the
 * path changes; the backend then stops working on the old file.
 */
export function useAudioFileReport(path: string | null) {
  const { data: report, error, reload } = useRemote(path, (reloads) =>
    invoke<AudioFileReport | null>('analyze_audio_file', { path, forceRecompute: reloads > 0 }),
  );
  return {
    report,
    error,
    // No report is no answer: another track was asked for meanwhile, and that request has its own.
    loading: path !== null && report === null && error === null,
    measureAgain: reload,
  };
}
