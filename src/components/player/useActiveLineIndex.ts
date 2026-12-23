import { useLiveSelector } from '../../state/livePlayback';
import { activeLineIndex } from './karaokeModel';
import type { LyricLineDto } from './lyricsStore';

/**
 * Index of the synced line being sung, or -1. The component renders when the line changes, not on
 * every position tick.
 */
export function useActiveLineIndex(lines: readonly LyricLineDto[], offsetMs: number, fallbackPositionMs: number): number {
  return useLiveSelector((s) => activeLineIndex(lines, (s.ready ? s.positionMs : fallbackPositionMs) - offsetMs));
}
