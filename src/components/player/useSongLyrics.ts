import { useMemo, useState } from 'react';
import { useLiveSelector } from '../../state/livePlayback';
import { useJapaneseLyrics, type JapaneseLyrics } from './lyricReadings';
import type { RomajiMode } from './lyricsModel';
import type { LyricLineDto, LyricsDto } from './lyricsStore';
import { findInterludes, lyricSpot, timeLyrics, type Interlude, type TimedLine } from './lyricsTiming';
import type { FillTiming } from './useSungFill';

const NO_LINES: LyricLineDto[] = [];

export interface SongLyrics extends JapaneseLyrics {
  /** Empty for untimed lyrics. */
  lines: LyricLineDto[];
  timed: TimedLine[];
  /** Long pauses by the index of the line after them. */
  interludes: ReadonlyMap<number, Interlude>;
  /** Where the song is, see `lyricSpot`. */
  spot: number;
  /** The line being sung, or -1. */
  activeIndex: number;
  timing: FillTiming;
}

/** Everything a view needs to show synced lyrics. Renders when the line changes, not with the position. */
export function useSongLyrics(
  lyrics: LyricsDto | null,
  mode: RomajiMode,
  offsetMs: number,
  fallbackPositionMs: number,
): SongLyrics {
  const japanese = useJapaneseLyrics(lyrics, mode);
  const lines = lyrics?.is_synced ? lyrics.lines : NO_LINES;
  const timed = useMemo(
    () => timeLyrics(lines, japanese.japanese, japanese.readings),
    [lines, japanese.japanese, japanese.readings],
  );
  const interludes = useMemo(() => findInterludes(lines, timed), [lines, timed]);
  const spot = useLiveSelector((s) =>
    lyricSpot(lines, interludes, (s.ready ? s.positionMs : fallbackPositionMs) - offsetMs),
  );
  // Kept from the start: a new object would render every line again.
  const [startMs] = useState(fallbackPositionMs);
  const timing = useMemo(() => ({ offsetMs, fallbackPositionMs: startMs }), [offsetMs, startMs]);
  return { ...japanese, lines, timed, interludes, spot, activeIndex: Number.isInteger(spot) ? spot : -1, timing };
}
