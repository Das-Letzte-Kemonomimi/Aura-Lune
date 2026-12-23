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
  tracks: TrackRecord[];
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

  return useStableCallback((status: PlaybackStatus, trackId: number) => {
    const { tracks, albums, showMessage, loc } = options;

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

    const track = tracks.find((t) => t.id === trackId);
    const album = (track?.album_id && albums.find((a) => a.id === track.album_id)?.title) || null;
    const listenedAt = Math.floor(Date.now() / 1000);

    if (toListenbrainz) {
      listenbrainzSentRef.current = trackId;
      options.setScrobbledTrackId?.(trackId);
      if (track) {
        invoke('submit_listenbrainz_listen', {
          token: listenbrainzToken,
          artist: track.artist,
          title: track.title,
          album,
          durationMs: track.duration_ms || null,
          listenedAt,
        })
          .then(() => showMessage(fmt(loc.notifications.scrobbledListenbrainz, track.title)))
          .catch((e: unknown) => console.warn('Failed to send the scrobble:', errorMessage(e)));
      }
    }

    if (toLastfm) {
      lastfmSentRef.current = trackId;
      options.setLastfmScrobbledTrackId?.(trackId);
      if (track) {
        invoke('lastfm_scrobble', {
          request: {
            session_key: lastfmSessionKey,
            artist: track.artist,
            track: track.title,
            album,
            timestamp: listenedAt,
            duration_sec: track.duration_ms ? Math.round(track.duration_ms / 1000) : null,
            api_key: options.lastfmCustomKey?.trim() || null,
            api_secret: options.lastfmCustomSecret?.trim() || null,
          },
        })
          .then(() => showMessage(fmt(loc.notifications.scrobbledLastfm, track.title)))
          .catch((e: unknown) => console.warn('Failed to send the Last.fm scrobble:', errorMessage(e)));
      }
    }
  });
}
