import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveSelector } from '../../state/livePlayback';
import { useJapaneseLyrics, type JapaneseLyrics } from './lyricReadings';
import type { RomajiMode } from './lyricsModel';
import {
  buildLyricsTrackKey,
  fetchLyrics,
  loadTrackLyrics,
  useTrackLyrics,
  type LyricLineDto,
  type LyricsTrack,
  type TrackLyrics,
} from './lyricsStore';
import { findInterludes, lyricSpot, timeLyrics, type Interlude, type TimedLine } from './lyricsTiming';
import { useRomajiMode } from './useRomajiMode';
import type { FillTiming } from './useSungFill';

const NO_LINES: LyricLineDto[] = [];

export interface SongLyrics extends TrackLyrics, JapaneseLyrics {
  trackKey: string;
  /** Asks for the lyrics again. */
  reload: () => void;
  /** Shared with every other lyrics view on screen (player, BigScreen, desktop overlay). */
  mode: RomajiMode;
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

/**
 * Loads the lyrics of a track, once for all views, and has everything a view needs to show them.
 * Renders when the line changes, not with the position.
 */
export function useSongLyrics(track: LyricsTrack, fallbackPositionMs: number): SongLyrics {
  const { trackPath, trackTitle, trackArtist, trackAlbum, durationSec } = track;
  const trackKey = buildLyricsTrackKey(track);
  const load = useCallback(
    (force: boolean) =>
      void loadTrackLyrics(
        trackKey,
        () => fetchLyrics({ trackPath, trackTitle, trackArtist, trackAlbum, durationSec }),
        force,
      ),
    [trackKey, trackPath, trackTitle, trackArtist, trackAlbum, durationSec],
  );
  useEffect(() => load(false), [load]);

  const entry = useTrackLyrics(trackKey);
  const { lyrics, offsetMs } = entry;
  const [mode] = useRomajiMode();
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
  return {
    ...entry,
    ...japanese,
    trackKey,
    reload: () => load(true),
    mode,
    lines,
    timed,
    interludes,
    spot,
    activeIndex: Number.isInteger(spot) ? spot : -1,
    timing,
  };
}
