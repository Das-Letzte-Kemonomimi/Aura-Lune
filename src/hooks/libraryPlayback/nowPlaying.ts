import { invoke, logFailure } from '../../api/ipc';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import { trackCoverUrl } from '../../utils/trackCover';
import type { ScrobbleAccounts } from '../useScrobblerManager';

/** Shows the track in the desktop's media controls and in Discord, with its cover. */
export function updateMediaControls(track: TrackRecord, album: AlbumRecord | undefined): void {
  invoke('update_mpris_metadata', {
    title: track.title,
    artist: track.artist,
    album: album?.title || 'Auralune Library',
    durationMs: track.duration_ms,
    artUrl: trackCoverUrl(track, album),
    trackId: track.id,
    albumId: album?.id ?? track.album_id,
  }).catch(logFailure('Failed to update MPRIS metadata'));
}

/** Linux desktop notification (libnotify / D-Bus). */
export function notifyDesktop(title: string, body: string): void {
  invoke('show_desktop_notification', { title, body, icon: null }).catch(
    logFailure('Failed to show desktop notification'),
  );
}

/** Tells ListenBrainz and Last.fm what starts to play; the finished listen follows later. */
export function sendNowPlaying(track: TrackRecord, album: string | null, accounts: ScrobbleAccounts): void {
  const { artist, title, duration_ms: durationMs } = track;
  if (accounts.listenbrainzToken) {
    invoke('submit_listenbrainz_playing_now', {
      token: accounts.listenbrainzToken,
      artist,
      title,
      album,
      durationMs: durationMs || null,
    }).catch(logFailure('ListenBrainz Playing Now error'));
  }
  if (accounts.lastfm) {
    invoke('lastfm_update_now_playing', {
      request: {
        ...accounts.lastfm,
        artist,
        track: title,
        album,
        duration_sec: durationMs ? Math.round(durationMs / 1000) : null,
        timestamp: null,
      },
    }).catch(logFailure('Last.fm Now Playing error'));
  }
}

/** Auto ReplayGain: album gain while an album plays on, track gain otherwise. */
export async function applyAutoReplayGain(track: TrackRecord, previousTrackId: number | null, isShuffle: boolean) {
  try {
    const previous = previousTrackId
      ? await invoke<TrackRecord | null>('get_library_track', { trackId: previousTrackId, path: null })
      : null;
    await invoke('apply_auto_replaygain', {
      isSameAlbum: track.album_id !== null && previous?.album_id === track.album_id,
      isShuffle,
    });
  } catch (e: unknown) {
    logFailure('Auto ReplayGain error')(e);
  }
}
