import React, { useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { PlaybackStatus } from '../types/playback';
import type { AlbumRecord, TrackRecord } from '../types/library';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { useStableCallback } from './useStableCallback';

/** Shorter tracks are never scrobbled. */
const MIN_TRACK_MS = 30_000;
/** A track counts after half of it, or after four minutes. */
const MAX_REQUIRED_MS = 240_000;
/** How far the previous track can play on under the name of the new one, at most. */
const MAX_CARRIED_MS = 10_000;
/** How long to wait before each new try of a listen that a service did not take. */
const RETRY_DELAYS_MS = [15_000, 60_000, 240_000];

type RetryTimers = Set<ReturnType<typeof setTimeout>>;

/**
 * Sends a listen, and sends it again later when the service did not take it. The listen keeps
 * the time it was heard at, and is sent whatever plays by then.
 */
function sendWithRetry(timers: RetryTimers, what: string, send: () => Promise<unknown>, attempt = 0): void {
  send().catch((e: unknown) => {
    const delayMs = RETRY_DELAYS_MS[attempt];
    if (delayMs === undefined) {
      console.warn(`Failed to send ${what}, giving up:`, errorMessage(e));
      return;
    }
    console.warn(`Failed to send ${what}, trying again in ${delayMs / 1000} s:`, errorMessage(e));
    const timer = setTimeout(() => {
      timers.delete(timer);
      sendWithRetry(timers, what, send, attempt + 1);
    }, delayMs);
    timers.add(timer);
  });
}

/** Where a track was in the last status that was really about it. */
interface TrackPlace {
  trackId: number;
  positionMs: number;
  durationMs: PlaybackStatus['duration_ms'];
}

export interface UseScrobbleTrackerOptions {
  albums: AlbumRecord[];
  listenbrainzEnabled?: boolean;
  listenbrainzToken?: string;
  scrobbledTrackId?: number | null;
  setScrobbledTrackId?: React.Dispatch<React.SetStateAction<number | null>>;
  lastfmEnabled?: boolean;
  lastfmSessionKey?: string;
  lastfmCustomKey?: string;
  lastfmCustomSecret?: string;
  lastfmScrobbledTrackId?: number | null;
  setLastfmScrobbledTrackId?: React.Dispatch<React.SetStateAction<number | null>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

function hasPlayedEnough({ state, duration_ms: durationMs, position_ms: positionMs }: PlaybackStatus): boolean {
  return (
    state === 'Playing' &&
    Boolean(durationMs) &&
    durationMs! >= MIN_TRACK_MS &&
    positionMs >= Math.min(durationMs! * 0.5, MAX_REQUIRED_MS)
  );
}

/** Reports finished listens to ListenBrainz and Last.fm. Returns the function to call with each status. */
export function useScrobbleTracker(options: UseScrobbleTrackerOptions): (status: PlaybackStatus, trackId: number) => void {
  const { scrobbledTrackId = null, lastfmScrobbledTrackId = null } = options;
  // Refs, because several statuses can arrive before React applies the new state.
  const listenbrainzSentRef = useRef<number | null>(scrobbledTrackId);
  const lastfmSentRef = useRef<number | null>(lastfmScrobbledTrackId);
  const lastPlaceRef = useRef<TrackPlace | null>(null);
  /** Position at which the new track first showed up with the values of the one before it. */
  const carriedFromMsRef = useRef<number | null>(null);
  useEffect(() => {
    listenbrainzSentRef.current = scrobbledTrackId;
  }, [scrobbledTrackId]);
  useEffect(() => {
    lastfmSentRef.current = lastfmScrobbledTrackId;
  }, [lastfmScrobbledTrackId]);

  const retryTimersRef = useRef<RetryTimers>(new Set());
  useEffect(() => {
    const timers = retryTimersRef.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  /** Lets the next status try again, unless another track has been marked since. */
  const unmark = (
    sentRef: React.RefObject<number | null>,
    setSent: React.Dispatch<React.SetStateAction<number | null>> | undefined,
    trackId: number,
  ) => {
    if (sentRef.current === trackId) sentRef.current = null;
    setSent?.((current) => (current === trackId ? null : current));
  };

  /**
   * After a change of track the status names the new one at once, but the position and duration are
   * those of the old one until it has faded out. They are the new track's own as soon as the
   * duration is another one or the position goes back. A track of the same length that starts at a
   * later place gives itself away by playing on for longer than any fade.
   */
  const isStillPreviousTrack = (status: PlaybackStatus, trackId: number): boolean => {
    const last = lastPlaceRef.current;
    const looksCarried =
      last !== null &&
      last.trackId !== trackId &&
      last.durationMs === status.duration_ms &&
      status.position_ms >= last.positionMs;
    if (!looksCarried) {
      carriedFromMsRef.current = null;
      return false;
    }
    carriedFromMsRef.current ??= status.position_ms;
    return status.position_ms - carriedFromMsRef.current <= MAX_CARRIED_MS;
  };

  return useStableCallback(async (status: PlaybackStatus, trackId: number) => {
    const { albums, showMessage, loc } = options;

    // Not the new track's own position yet. The last place stays, so its start is noticed below.
    if (status.is_loading || isStillPreviousTrack(status, trackId)) return;
    const lastPositionMs = lastPlaceRef.current?.positionMs ?? 0;
    lastPlaceRef.current = { trackId, positionMs: status.position_ms, durationMs: status.duration_ms };

    // Back at the start of the track (a loop, or a seek): the next listen counts again.
    if (status.position_ms < 3000 && lastPositionMs > 5000) {
      listenbrainzSentRef.current = null;
      lastfmSentRef.current = null;
      options.setScrobbledTrackId?.(null);
      options.setLastfmScrobbledTrackId?.(null);
    }
    if (!hasPlayedEnough(status)) return;

    const listenbrainzToken = options.listenbrainzEnabled ? options.listenbrainzToken : '';
    const lastfmSessionKey = options.lastfmEnabled ? options.lastfmSessionKey : '';
    const toListenbrainz = Boolean(listenbrainzToken) && listenbrainzSentRef.current !== trackId;
    const toLastfm = Boolean(lastfmSessionKey) && lastfmSentRef.current !== trackId;
    if (!toListenbrainz && !toLastfm) return;

    const { setScrobbledTrackId, setLastfmScrobbledTrackId, lastfmCustomKey, lastfmCustomSecret } = options;
    const listenedAt = Math.floor(Date.now() / 1000);

    // Marked before the lookup, so the statuses that arrive meanwhile do not send the listen twice.
    if (toListenbrainz) {
      listenbrainzSentRef.current = trackId;
      setScrobbledTrackId?.(trackId);
    }
    if (toLastfm) {
      lastfmSentRef.current = trackId;
      setLastfmScrobbledTrackId?.(trackId);
    }

    let track: TrackRecord | null;
    try {
      track = await invoke<TrackRecord | null>('get_library_track', { trackId, path: null });
    } catch (e: unknown) {
      console.warn('Failed to look up the track to scrobble:', errorMessage(e));
      if (toListenbrainz) unmark(listenbrainzSentRef, setScrobbledTrackId, trackId);
      if (toLastfm) unmark(lastfmSentRef, setLastfmScrobbledTrackId, trackId);
      return;
    }
    if (!track) return;
    const { title, artist, album_id: albumId, duration_ms: durationMs } = track;
    const album = (albumId && albums.find((a) => a.id === albumId)?.title) || null;

    if (toListenbrainz) {
      sendWithRetry(retryTimersRef.current, 'the ListenBrainz listen', () =>
        invoke('submit_listenbrainz_listen', {
          token: listenbrainzToken,
          artist,
          title,
          album,
          durationMs: durationMs || null,
          listenedAt,
        }).then(() => showMessage(fmt(loc.notifications.scrobbledListenbrainz, title)))
      );
    }

    if (toLastfm) {
      sendWithRetry(retryTimersRef.current, 'the Last.fm scrobble', () =>
        invoke('lastfm_scrobble', {
          request: {
            session_key: lastfmSessionKey,
            artist,
            track: title,
            album,
            timestamp: listenedAt,
            duration_sec: durationMs ? Math.round(durationMs / 1000) : null,
            api_key: lastfmCustomKey?.trim() || null,
            api_secret: lastfmCustomSecret?.trim() || null,
          },
        }).then(() => showMessage(fmt(loc.notifications.scrobbledLastfm, title)))
      );
    }
  });
}
