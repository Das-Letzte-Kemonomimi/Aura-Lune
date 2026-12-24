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
  const lastPositionMsRef = useRef<number>(0);
  useEffect(() => {
    listenbrainzSentRef.current = scrobbledTrackId;
  }, [scrobbledTrackId]);
  useEffect(() => {
    lastfmSentRef.current = lastfmScrobbledTrackId;
  }, [lastfmScrobbledTrackId]);

  /** Lets the next status try again, unless another track has been marked since. */
  const unmark = (
    sentRef: React.RefObject<number | null>,
    setSent: React.Dispatch<React.SetStateAction<number | null>> | undefined,
    trackId: number,
  ) => {
    if (sentRef.current === trackId) sentRef.current = null;
    setSent?.((current) => (current === trackId ? null : current));
  };

  return useStableCallback(async (status: PlaybackStatus, trackId: number) => {
    const { albums, showMessage, loc } = options;

    // Back at the start of the track (a loop, or a seek): the next listen counts again.
    if (status.position_ms < 3000 && lastPositionMsRef.current > 5000) {
      listenbrainzSentRef.current = null;
      lastfmSentRef.current = null;
      options.setScrobbledTrackId?.(null);
      options.setLastfmScrobbledTrackId?.(null);
    }
    lastPositionMsRef.current = status.position_ms;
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
      invoke('submit_listenbrainz_listen', {
        token: listenbrainzToken,
        artist,
        title,
        album,
        durationMs: durationMs || null,
        listenedAt,
      })
        .then(() => showMessage(fmt(loc.notifications.scrobbledListenbrainz, title)))
        .catch((e: unknown) => console.warn('Failed to send the scrobble:', errorMessage(e)));
    }

    if (toLastfm) {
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
      })
        .then(() => showMessage(fmt(loc.notifications.scrobbledLastfm, title)))
        .catch((e: unknown) => console.warn('Failed to send the Last.fm scrobble:', errorMessage(e)));
    }
  });
}
