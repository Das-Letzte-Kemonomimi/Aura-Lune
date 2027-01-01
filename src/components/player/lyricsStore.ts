import { useSyncExternalStore } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { cleanLineEnds, shiftLine } from './karaokeModel';
import { parsePlainLyrics, placeLines, type SingingTimes, type UntimedLine } from './lyricsPlacement';
import type { LyricReadings } from './lyricReadings';
import { isJapaneseLyrics } from './lyricsTiming';

interface LyricWordDto {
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

/** `auto_distributed` is never sent by the backend: the times were estimated here. */
type LyricsSource = 'local_lrc' | 'embedded' | 'lrclib' | 'auto_distributed';

export interface LyricsDto {
  is_synced: boolean;
  lines: LyricLineDto[];
  plain_lyrics: string | null;
  source: LyricsSource;
  /** Language code of the lyrics, if the source says. */
  language?: string | null;
}

/** What is known about the lyrics of one track, shared by every view that shows them. */
export interface TrackLyrics {
  /** Stay while they are loaded again. */
  lyrics: LyricsDto | null;
  /** The lyrics before Auto-Sync, until it is undone or saved. */
  previousLyrics: LyricsDto | null;
  offsetMs: number;
  loading: boolean;
  error: string | null;
}

const EMPTY: TrackLyrics = { lyrics: null, previousLyrics: null, offsetMs: 0, loading: false, error: null };

const MAX_CACHED_TRACKS = 20;
const tracks = new Map<string, TrackLyrics>();
const listeners = new Set<() => void>();
/** The newest request of each track, while it is pending. */
const inFlight = new Map<string, symbol>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

function setTrack(trackKey: string, next: TrackLyrics): void {
  if (!tracks.has(trackKey) && tracks.size >= MAX_CACHED_TRACKS) {
    const [oldestKey] = tracks.keys();
    tracks.delete(oldestKey);
  }
  tracks.set(trackKey, next);
  emit();
}

/** Only for a track that is known: a new entry here would keep its lyrics from being loaded. */
function patchTrack(trackKey: string, patch: Partial<TrackLyrics>): void {
  const known = tracks.get(trackKey);
  if (known) setTrack(trackKey, { ...known, ...patch });
}

export interface LyricsTrack {
  trackPath?: string | null;
  trackTitle: string;
  trackArtist: string;
  trackAlbum?: string | null;
  durationSec?: number | null;
}

/** Empty for a track that cannot be looked up: nothing is loaded or stored for it. */
export function buildLyricsTrackKey({ trackPath, trackTitle, trackArtist, trackAlbum }: LyricsTrack): string {
  if (trackPath) return `path:${trackPath}`;
  return trackTitle ? `meta:${trackArtist}\0${trackTitle}\0${trackAlbum ?? ''}` : '';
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

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTrackLyrics(trackKey: string): TrackLyrics {
  return useSyncExternalStore(subscribe, () => tracks.get(trackKey) ?? EMPTY);
}

/** Loads the lyrics of a track once; with `force` again, over a request that is still pending. */
export async function loadTrackLyrics(
  trackKey: string,
  fetcher: () => Promise<LyricsDto | null>,
  force = false,
): Promise<void> {
  const known = tracks.get(trackKey);
  if (!trackKey || (known && !force)) return;

  const request = Symbol(trackKey);
  inFlight.set(trackKey, request);
  setTrack(trackKey, { ...EMPTY, lyrics: known?.lyrics ?? null, loading: true });

  const answer = await fetcher().then(
    (lyrics): TrackLyrics => ({ ...EMPTY, lyrics }),
    (e: unknown): TrackLyrics => ({ ...EMPTY, error: errorMessage(e) }),
  );
  // A newer request for this track has its own place here and its own answer.
  if (inFlight.get(trackKey) !== request) return;
  inFlight.delete(trackKey);
  setTrack(trackKey, answer);
}

export function setTrackOffsetMs(trackKey: string, offsetMs: number): void {
  patchTrack(trackKey, { offsetMs });
}

/** Moves one line to the time it is sung at, which makes the lyrics synced ones. */
export function setLineTime(trackKey: string, index: number, timeMs: number): void {
  const { lyrics } = tracks.get(trackKey) ?? EMPTY;
  if (!lyrics) return;
  const lines = lyrics.lines.map((line, i) => (i === index ? shiftLine(line, timeMs - line.time_ms) : line));
  patchTrack(trackKey, { lyrics: { ...lyrics, lines, is_synced: true } });
}

/** The lyrics are in an .lrc file now, with `offsetMs` added to all times; Auto-Sync can no longer be undone. */
export function markLyricsSaved(trackKey: string, offsetMs: number): void {
  const { lyrics } = tracks.get(trackKey) ?? EMPTY;
  if (!lyrics) return;
  const lines = linesToSave(lyrics, offsetMs);
  patchTrack(trackKey, { lyrics: { ...lyrics, lines, source: 'local_lrc' }, previousLyrics: null, offsetMs: 0 });
}

export function linesToSave(lyrics: LyricsDto, offsetMs: number): LyricLineDto[] {
  return cleanLineEnds(lyrics.lines.map((line) => shiftLine(line, offsetMs)));
}

/** Where a library track is sung, or `null` when that is not known. */
export async function fetchSingingTimes(trackId: number | null | undefined): Promise<SingingTimes | null> {
  if (trackId == null) return null;
  try {
    return await invoke<SingingTimes | null>('get_singing_times', { trackId });
  } catch (e: unknown) {
    // The lines can be placed without it, only less exactly.
    console.warn('Could not find where the song is sung:', errorMessage(e));
    return null;
  }
}

/** Replaces the times of all lines with estimated ones, which can be undone. `false` without any lines. */
export function autoDistributeTrackLyrics(
  trackKey: string,
  durationSec: number | null | undefined,
  singing: SingingTimes | null,
  readings: LyricReadings,
): boolean {
  const { lyrics, previousLyrics } = tracks.get(trackKey) ?? EMPTY;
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
  const lines = placeLines(untimed, singing, durationMs, isJapaneseLyrics(lyrics), readings);
  patchTrack(trackKey, {
    previousLyrics: previousLyrics ?? lyrics,
    lyrics: { ...lyrics, is_synced: true, lines, source: 'auto_distributed' },
    offsetMs: 0,
  });
  return true;
}

export function revertAutoDistributeTrackLyrics(trackKey: string): void {
  const { previousLyrics } = tracks.get(trackKey) ?? EMPTY;
  if (previousLyrics) patchTrack(trackKey, { lyrics: previousLyrics, previousLyrics: null, offsetMs: 0 });
}

export function pendingLyricsRequestsForTests(): number {
  return inFlight.size;
}

export function resetLyricsStoreForTests(): void {
  tracks.clear();
  inFlight.clear();
  emit();
}
