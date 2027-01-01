import { useEffect, useRef, type RefObject } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { PlaybackStatus } from '../types/playback';
import type { AlbumRecord, TrackRecord } from '../types/library';
import { fmt } from '../utils/fmt';
import type { Messenger } from './useAttempt';
import { NO_SENT_SCROBBLES, type ScrobbleAccounts, type SentScrobbles } from './useScrobblerManager';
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
    const delayMs = RETRY_DELAYS_MS.at(attempt);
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

/** A finished listen, with the time it was heard at. */
interface Listen {
  title: string;
  artist: string;
  album: string | null;
  durationMs: number | null;
  listenedAt: number;
}

/** Where a track was in the last status that was really about it. */
interface TrackPlace {
  trackId: number;
  positionMs: number;
  durationMs: PlaybackStatus['duration_ms'];
}

export interface UseScrobbleTrackerOptions extends Messenger {
  albums: AlbumRecord[];
  scrobbleAccounts: ScrobbleAccounts;
  sentScrobblesRef: RefObject<SentScrobbles>;
}

function hasPlayedEnough({ state, duration_ms: durationMs, position_ms: positionMs }: PlaybackStatus): boolean {
  return (
    state === 'Playing' &&
    durationMs !== null &&
    durationMs >= MIN_TRACK_MS &&
    positionMs >= Math.min(durationMs * 0.5, MAX_REQUIRED_MS)
  );
}

/** Reports finished listens to ListenBrainz and Last.fm. Returns the function to call with each status. */
export function useScrobbleTracker({
  albums,
  scrobbleAccounts,
  sentScrobblesRef,
  showMessage,
  loc,
}: UseScrobbleTrackerOptions): (status: PlaybackStatus, trackId: number) => void {
  const lastPlaceRef = useRef<TrackPlace | null>(null);
  /** Position at which the new track first showed up with the values of the one before it. */
  const carriedFromMsRef = useRef<number | null>(null);

  const retryTimersRef = useRef<RetryTimers>(new Set());
  useEffect(() => {
    const timers = retryTimersRef.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  const reportListenbrainz = (listen: Listen, token: string) =>
    sendWithRetry(retryTimersRef.current, 'the ListenBrainz listen', async () => {
      await invoke('submit_listenbrainz_listen', { token, ...listen });
      showMessage(fmt(loc.notifications.scrobbledListenbrainz, listen.title));
    });

  const reportLastfm = (listen: Listen, account: NonNullable<ScrobbleAccounts['lastfm']>) =>
    sendWithRetry(retryTimersRef.current, 'the Last.fm scrobble', async () => {
      await invoke('lastfm_scrobble', {
        request: {
          ...account,
          artist: listen.artist,
          track: listen.title,
          album: listen.album,
          timestamp: listen.listenedAt,
          duration_sec: listen.durationMs ? Math.round(listen.durationMs / 1000) : null,
        },
      });
      showMessage(fmt(loc.notifications.scrobbledLastfm, listen.title));
    });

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

  const report = async (trackId: number) => {
    const sent = sentScrobblesRef.current;
    const listenbrainzToken = sent.listenbrainz === trackId ? null : scrobbleAccounts.listenbrainzToken;
    const lastfm = sent.lastfm === trackId ? null : scrobbleAccounts.lastfm;
    if (!listenbrainzToken && !lastfm) return;

    // Marked before the lookup, so the statuses that arrive meanwhile do not send the listen twice.
    const marked: SentScrobbles = {
      listenbrainz: listenbrainzToken ? trackId : sent.listenbrainz,
      lastfm: lastfm ? trackId : sent.lastfm,
    };
    sentScrobblesRef.current = marked;
    const listenedAt = Math.floor(Date.now() / 1000);

    let track: TrackRecord | null;
    try {
      track = await invoke<TrackRecord | null>('get_library_track', { trackId, path: null });
    } catch (e: unknown) {
      console.warn('Failed to look up the track to scrobble:', errorMessage(e));
      // The next status tries again, unless another track has been marked since.
      if (sentScrobblesRef.current === marked) sentScrobblesRef.current = sent;
      return;
    }
    if (!track) return;

    const { title, artist, album_id: albumId } = track;
    const album = albums.find((a) => a.id === albumId)?.title || null;
    const listen: Listen = { title, artist, album, durationMs: track.duration_ms || null, listenedAt };
    if (listenbrainzToken) reportListenbrainz(listen, listenbrainzToken);
    if (lastfm) reportLastfm(listen, lastfm);
  };

  return useStableCallback((status: PlaybackStatus, trackId: number) => {
    // Not the new track's own position yet. The last place stays, so its start is noticed below.
    if (status.is_loading || isStillPreviousTrack(status, trackId)) return;
    const lastPositionMs = lastPlaceRef.current?.positionMs ?? 0;
    lastPlaceRef.current = { trackId, positionMs: status.position_ms, durationMs: status.duration_ms };

    // Back at the start of the track (a loop, or a seek): the next listen counts again.
    if (status.position_ms < 3000 && lastPositionMs > 5000) sentScrobblesRef.current = NO_SENT_SCROBBLES;
    if (hasPlayedEnough(status)) void report(trackId);
  });
}
