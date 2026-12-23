import { useSyncExternalStore } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { parsePlainLyrics, placeLines, type SingingTimes, type UntimedLine } from './lyricsPlacement';
import type { LyricReadings } from './lyricReadings';
import { isJapaneseLyrics } from './lyricsTiming';

export interface LyricWordDto {
  time_ms: number;
  end_ms?: number | null;
  text: string;
}

export interface LyricLineDto {
  time_ms: number;
  /** When the singing stops, only if the source says so and it is before the next line. */
  end_ms?: number | null;
  text: string;
  /** A second text for the same moment, usually a translation; may span several lines. */
  translation?: string | null;
  /** Only for word-timed lyrics; the texts join up to `text`. */
  words?: LyricWordDto[];
}

export interface LyricsDto {
  is_synced: boolean;
  lines: LyricLineDto[];
  plain_lyrics: string | null;
  source: string; // "local_lrc" | "embedded" | "lrclib" | "auto_distributed"
  /** Language code of the lyrics, if the source says. */
  language?: string | null;
}

export interface TrackLyricsEntry {
  lyrics: LyricsDto | null;
  previousLyrics: LyricsDto | null;
  offsetMs: number;
  loading: boolean;
  error: string | null;
  fetched: boolean;
}

const EMPTY_ENTRY: TrackLyricsEntry = {
  lyrics: null,
  previousLyrics: null,
  offsetMs: 0,
  loading: false,
  error: null,
  fetched: false,
};

const MAX_CACHED_TRACKS = 20;
const entries = new Map<string, TrackLyricsEntry>();
const listeners = new Set<() => void>();
const inFlight = new Map<string, number>();
let requestSeq = 0;

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function getEntry(trackKey: string): TrackLyricsEntry {
  if (!trackKey) return EMPTY_ENTRY;
  return entries.get(trackKey) ?? EMPTY_ENTRY;
}

function setEntry(trackKey: string, next: TrackLyricsEntry): void {
  if (!trackKey) return;
  if (!entries.has(trackKey) && entries.size >= MAX_CACHED_TRACKS) {
    const oldestKey = entries.keys().next().value;
    if (oldestKey !== undefined) {
      entries.delete(oldestKey);
    }
  }
  entries.set(trackKey, next);
  emit();
}

export function buildLyricsTrackKey(params: {
  trackPath?: string | null;
  trackTitle: string;
  trackArtist: string;
  trackAlbum?: string | null;
}): string {
  if (params.trackPath) {
    return `path:${params.trackPath}`;
  }
  if (params.trackTitle) {
    return `meta:${params.trackArtist}\0${params.trackTitle}\0${params.trackAlbum ?? ''}`;
  }
  return '';
}

export interface LyricsTrack {
  trackPath?: string | null;
  trackTitle: string;
  trackArtist: string;
  trackAlbum?: string | null;
  durationSec?: number | null;
}

export function fetchLyrics(track: LyricsTrack): Promise<LyricsDto | null> {
  return invoke<LyricsDto | null>('get_lyrics', {
    trackPath: track.trackPath || null,
    title: track.trackTitle || 'Unknown',
    artist: track.trackArtist || 'Unknown',
    album: track.trackAlbum || null,
    durationSec: track.durationSec || null,
  });
}

export function useTrackLyrics(trackKey: string): TrackLyricsEntry {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => getEntry(trackKey),
    () => getEntry(trackKey),
  );
}

export async function loadTrackLyrics(
  trackKey: string,
  fetcher: () => Promise<LyricsDto | null>,
  force = false,
): Promise<void> {
  if (!trackKey) return;
  const current = entries.get(trackKey);
  if (!force && current && (current.fetched || current.loading)) {
    return;
  }

  const seq = ++requestSeq;
  inFlight.set(trackKey, seq);

  setEntry(trackKey, {
    lyrics: force ? current?.lyrics ?? null : null,
    previousLyrics: null,
    offsetMs: 0,
    loading: true,
    error: null,
    fetched: false,
  });

  try {
    const data = await fetcher();
    if (inFlight.get(trackKey) !== seq) return;
    setEntry(trackKey, {
      lyrics: data,
      previousLyrics: null,
      offsetMs: 0,
      loading: false,
      error: null,
      fetched: true,
    });
  } catch (err: unknown) {
    if (inFlight.get(trackKey) !== seq) return;
    setEntry(trackKey, {
      lyrics: null,
      previousLyrics: null,
      offsetMs: 0,
      loading: false,
      error: errorMessage(err),
      fetched: true,
    });
  } finally {
    // Kept only while pending; a newer request for this track has its own number here.
    if (inFlight.get(trackKey) === seq) inFlight.delete(trackKey);
  }
}

export function setTrackLyrics(
  trackKey: string,
  updater: (prev: LyricsDto | null) => LyricsDto | null,
): void {
  if (!trackKey) return;
  const current = getEntry(trackKey);
  setEntry(trackKey, {
    ...current,
    lyrics: updater(current.lyrics),
  });
}

export function setTrackOffsetMs(
  trackKey: string,
  updater: number | ((prev: number) => number),
): void {
  if (!trackKey) return;
  const current = getEntry(trackKey);
  const nextOffset = typeof updater === 'function' ? updater(current.offsetMs) : updater;
  if (nextOffset === current.offsetMs) return;
  setEntry(trackKey, {
    ...current,
    offsetMs: nextOffset,
  });
}

/** Where a library track is sung, or `null` when that is not known. */
export async function fetchSingingTimes(trackId: number | null | undefined): Promise<SingingTimes | null> {
  if (trackId == null) return null;
  try {
    return (await invoke<SingingTimes | null>('get_singing_times', { trackId })) ?? null;
  } catch (e: unknown) {
    // The lines can be placed without it, only less exactly.
    console.warn('Could not find where the song is sung:', errorMessage(e));
    return null;
  }
}

/** Replaces the times of all lines with estimated ones, which can be undone. */
export function autoDistributeTrackLyrics(
  trackKey: string,
  durationSec?: number | null,
  singing: SingingTimes | null = null,
  readings?: LyricReadings,
): boolean {
  if (!trackKey) return false;
  const current = getEntry(trackKey);
  const lyrics = current.lyrics;
  if (!lyrics) return false;

  const untimed: UntimedLine[] =
    lyrics.lines.length > 0
      ? lyrics.lines.map((line, i) => ({
          text: line.text,
          translation: line.translation,
          startsStanza: i === 0 || lyrics.lines[i - 1].end_ms != null,
        }))
      : parsePlainLyrics(lyrics.plain_lyrics ?? '');
  if (untimed.length === 0) return false;

  const durationMs = durationSec && durationSec > 10 ? durationSec * 1000 : 180_000;
  setEntry(trackKey, {
    ...current,
    previousLyrics: current.previousLyrics ?? lyrics,
    lyrics: {
      is_synced: true,
      lines: placeLines(untimed, singing, durationMs, isJapaneseLyrics(lyrics), readings),
      plain_lyrics: lyrics.plain_lyrics,
      language: lyrics.language,
      source: 'auto_distributed',
    },
    offsetMs: 0,
  });
  return true;
}

export function revertAutoDistributeTrackLyrics(trackKey: string): boolean {
  if (!trackKey) return false;
  const current = getEntry(trackKey);
  if (!current.previousLyrics) return false;

  setEntry(trackKey, {
    ...current,
    lyrics: current.previousLyrics,
    previousLyrics: null,
    offsetMs: 0,
  });
  return true;
}

export function clearTrackPreviousLyrics(trackKey: string): void {
  if (!trackKey) return;
  const current = getEntry(trackKey);
  if (current.previousLyrics === null) return;
  setEntry(trackKey, {
    ...current,
    previousLyrics: null,
  });
}

export function pendingLyricsRequestsForTests(): number {
  return inFlight.size;
}

export function resetLyricsStoreForTests(): void {
  entries.clear();
  inFlight.clear();
  requestSeq = 0;
  emit();
}
