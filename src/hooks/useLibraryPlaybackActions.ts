import React, { useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { currentPositionMs } from '../state/livePlayback';
import { useStableCallback } from './useStableCallback';
import type { TrackRecord, AlbumRecord, PlaybackStatus } from '../types/player';
import type { FoundTrack, LibraryTrackQuery } from '../types/library';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import type { AlbumPlaybackBehavior } from '../types/playback';
import type { TrackStatsData } from '../components/modals/TrackStatsModal';
import type { Translations } from '../i18n';
import { basenameOf } from '../utils/exportPaths';
import { formatTime, formatTimeMs } from '../utils/timeFormat';
import { vinylSimulator } from '../utils/vinylSimulator';
import { fmt } from '../utils/fmt';
import {
  buildPlaylistOrigins,
  buildShuffledPlaylistOrigins,
  type PlaylistOrigins,
  type PlaylistRef,
} from '../utils/playlistOrigins';

/** The library tracks of files that were just added, one entry per path (`null`: not in the library). */
async function findLibraryTracks(paths: string[]): Promise<Array<FoundTrack | null>> {
  return (await invoke<Array<FoundTrack | null> | null>('find_library_tracks', { paths })) ?? [];
}

export interface UseLibraryPlaybackActionsOptions {
  tracks: TrackRecord[];
  setTracks: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  albums: AlbumRecord[];
  queue: PlaybackQueue;
  refreshQueue: () => Promise<void>;
  albumPlaybackMode: AlbumPlaybackBehavior;
  /** Remembers which playlist the queue items made by a play action came from. */
  onPlaylistQueued?: (origins: PlaylistOrigins, replace: boolean) => void;
  activeTrackId: number | null;
  setActiveTrackId: React.Dispatch<React.SetStateAction<number | null>>;
  setFilePath: React.Dispatch<React.SetStateAction<string>>;
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  trackDirectCover: string | null;
  desktopNotificationsEnabled: boolean;
  replaygainMode: string;
  listenbrainzEnabled: boolean;
  listenbrainzToken: string;
  setScrobbledTrackId: React.Dispatch<React.SetStateAction<number | null>>;
  lastfmEnabled: boolean;
  lastfmSessionKey: string;
  lastfmCustomKey: string;
  lastfmCustomSecret: string;
  setLastfmScrobbledTrackId: React.Dispatch<React.SetStateAction<number | null>>;
  setCurrentBookmark: React.Dispatch<React.SetStateAction<number | null>>;
  handleSeek: (posMs: number) => Promise<void>;
  handleScanPaths: (
    paths: string[],
    options?: { skipAutoActivate?: boolean },
  ) => Promise<boolean>;
  filteredTracks: TrackRecord[];
  /** Optional SQLite query builder for server-side Shuffle All on 50k+ libraries. */
  buildCurrentTrackQuery?: (overrides?: Partial<LibraryTrackQuery>) => LibraryTrackQuery;
  statsModalTrack: TrackStatsData | null;
  setStatsModalTrack: React.Dispatch<React.SetStateAction<TrackStatsData | null>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useLibraryPlaybackActions({
  tracks,
  setTracks,
  albums,
  queue,
  refreshQueue,
  albumPlaybackMode,
  onPlaylistQueued,
  activeTrackId,
  setActiveTrackId,
  setFilePath,
  status,
  setStatus,
  trackDirectCover,
  desktopNotificationsEnabled,
  replaygainMode,
  listenbrainzEnabled,
  listenbrainzToken,
  setScrobbledTrackId,
  lastfmEnabled,
  lastfmSessionKey,
  lastfmCustomKey,
  lastfmCustomSecret,
  setLastfmScrobbledTrackId,
  setCurrentBookmark,
  handleSeek,
  handleScanPaths,
  filteredTracks,
  buildCurrentTrackQuery,
  statsModalTrack,
  setStatsModalTrack,
  showMessage,
  loc,
}: UseLibraryPlaybackActionsOptions) {
  const isPlayingLibraryTrackRef = useRef<boolean>(false);

  // Player control: load a file directly
  const handleLoadFile = useStableCallback(async (path: string): Promise<boolean> => {
    try {
      setFilePath(path);
      const matchingTrack = tracks.find((t) => t.path === path || path.endsWith(t.path));
      setActiveTrackId(matchingTrack ? matchingTrack.id : null);
      const matchingAlbum = matchingTrack ? albums.find((a) => a.id === matchingTrack.album_id) : null;
      const appCover = matchingAlbum?.cover_path || trackDirectCover || null;

      const filename = basenameOf(path);
      invoke('update_mpris_metadata', {
        title: matchingTrack?.title || filename,
        artist: matchingTrack?.artist || 'Local File',
        album: matchingAlbum?.title || 'Auralune Player',
        durationMs: matchingTrack?.duration_ms || 0,
        artUrl: appCover,
        trackId: matchingTrack?.id ?? null,
        albumId: matchingAlbum?.id ?? matchingTrack?.album_id ?? null,
      }).catch((e: unknown) => console.warn('Failed to update MPRIS metadata:', errorMessage(e)));

      await invoke('load_file', { path });

      // Linux desktop notification (libnotify / D-Bus)
      if (desktopNotificationsEnabled) {
        invoke('show_desktop_notification', {
          title: matchingTrack?.title || filename,
          body: matchingTrack?.artist || 'Local File',
          icon: null,
        }).catch((e: unknown) => console.warn('Failed to show desktop notification:', errorMessage(e)));
      }

      showMessage(fmt(loc.notifications.fileLoaded, path));
      return true;
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    }
  });

  const handleLoadAndPlay = useStableCallback(async (path: string, seekMs?: number) => {
    const loaded = await handleLoadFile(path);
    if (!loaded) return;
    try {
      await invoke('play');
      if (seekMs !== undefined) {
        await handleSeek(seekMs);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // System audio file picker (kdialog Dolphin / zenity)
  const handlePickFiles = useStableCallback(async () => {
    try {
      const selected = await invoke<string[]>('pick_files');
      if (selected && selected.length > 0) {
        showMessage(fmt(loc.notifications.filesSelectedDolphin, String(selected.length)));
        await handleScanPaths(selected);

        const found = await findLibraryTracks(selected);
        const items: QueueItem[] = selected.map((filePath, idx) => {
          const matchingTrack = found[idx]?.track;
          const fname = basenameOf(filePath);
          return {
            id: `picked-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
            track_id: matchingTrack?.id ?? null,
            uri: filePath,
            title: matchingTrack?.title || fname,
            artist: matchingTrack?.artist || 'Local File',
            album: found[idx]?.album || null,
            duration_ms: matchingTrack?.duration_ms || 0,
          };
        });

        if (albumPlaybackMode === 'replace') {
          await invoke('set_queue', { items, startIndex: 0 });
          await refreshQueue();
        } else if (albumPlaybackMode === 'append') {
          await invoke('extend_and_play_queue', { items, offset: 0 });
          await refreshQueue();
        } else {
          await handleLoadFile(selected[0]);
          await invoke('play');
          await refreshQueue();
        }
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Dropped files or folders (drag & drop)
  const handleDropPaths = useStableCallback(async (paths: string[]) => {
    if (!paths || paths.length === 0) return;
    const singlePath = paths.length === 1 ? paths[0] : null;
    const isSingleAudio = Boolean(
      singlePath && /\.(flac|mp3|ogg|wav|m4a|aac|opus|alac|aiff|ape|wma)$/i.test(singlePath),
    );
    try {
      await handleScanPaths(paths, { skipAutoActivate: isSingleAudio });
      if (singlePath && isSingleAudio) {
        const [found] = await findLibraryTracks([singlePath]);
        const matchedTrack = found?.track;
        const targetPath = matchedTrack?.path ?? singlePath;
        const fname = basenameOf(targetPath);
        setActiveTrackId(matchedTrack?.id ?? null);
        setFilePath(targetPath);

        if (albumPlaybackMode === 'single') {
          await invoke('load_file', { path: targetPath });
          await invoke('play');
        } else {
          const item: QueueItem = {
            id: `drop-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            track_id: matchedTrack?.id ?? null,
            uri: targetPath,
            title: matchedTrack?.title || fname,
            artist: matchedTrack?.artist || 'Local File',
            album: found?.album || null,
            duration_ms: matchedTrack?.duration_ms || 0,
          };
          if (albumPlaybackMode === 'append') {
            await invoke('extend_and_play_queue', { items: [item], offset: 0 });
          } else {
            await invoke('set_queue', { items: [item], startIndex: 0 });
          }
        }
        await refreshQueue();
        const nextStatus = await invoke<PlaybackStatus | null>('get_status').catch(() => null);
        if (nextStatus) {
          setStatus(nextStatus);
        }
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Play a library track, with bookmarks, the queue context and the global loop
  const handlePlayLibraryTrack = useStableCallback(async (track: TrackRecord, contextTracks?: TrackRecord[], playlist?: PlaylistRef, startIndexOverride?: number) => {
    if (isPlayingLibraryTrackRef.current) return;
    isPlayingLibraryTrackRef.current = true;
    const safetyTimeout = setTimeout(() => {
      isPlayingLibraryTrackRef.current = false;
    }, 4000);
    try {
      setActiveTrackId(track.id);
      setFilePath(track.path);

      // 1. Update Discord RPC / MPRIS right away (0 ms), with the cover
      const matchingAlbum = albums.find((a) => a.id === track.album_id);
      const appCover = matchingAlbum?.cover_path || trackDirectCover || null;

      invoke('update_mpris_metadata', {
        title: track.title,
        artist: track.artist,
        album: matchingAlbum?.title || 'Auralune Library',
        durationMs: track.duration_ms,
        artUrl: appCover,
        trackId: track.id,
        albumId: matchingAlbum?.id ?? track.album_id ?? null,
      }).catch((e: unknown) => console.warn('Failed to update MPRIS metadata:', errorMessage(e)));

      // 2. Check bookmark before starting playback so resume seeks silently during preroll (zero 0:00 blip)
      const bookmark = await invoke<number | null>('get_bookmark', { trackId: track.id }).catch(() => null);
      setCurrentBookmark(bookmark ?? null);
      const resumePosMs = bookmark && bookmark > 2000 ? bookmark : null;

      // 3. Manage the playback queue according to albumPlaybackMode and the context
      const effectiveTracks = contextTracks && contextTracks.length > 0 ? contextTracks : [track];
      const buildQueueItems = () =>
        effectiveTracks.map((t, idx) => {
          const alb = albums.find((a) => a.id === t.album_id);
          return {
            id: `track-${t.id}-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
            track_id: t.id,
            uri: t.path,
            title: t.title,
            artist: t.artist,
            album: alb?.title || t.album_artist || null,
            duration_ms: t.duration_ms || 0,
          };
        });

      if (albumPlaybackMode === 'replace') {
        const hasValidOverride =
          startIndexOverride !== undefined &&
          startIndexOverride >= 0 &&
          startIndexOverride < effectiveTracks.length;
        const trackIdx = hasValidOverride ? startIndexOverride : effectiveTracks.findIndex((t) => t.id === track.id);
        const startIndex = trackIdx >= 0 ? trackIdx : 0;
        const items = buildQueueItems();
        await invoke('set_queue', {
          items,
          startIndex,
          startPositionMs: resumePosMs,
        });
        // The queue was replaced: what it came from is the playlist, or nothing.
        onPlaylistQueued?.(playlist ? buildPlaylistOrigins(playlist, items) : new Map(), true);
        await refreshQueue();
      } else if (albumPlaybackMode === 'append') {
        const hasValidOverride =
          startIndexOverride !== undefined &&
          startIndexOverride >= 0 &&
          startIndexOverride < effectiveTracks.length;
        const trackIdx = hasValidOverride ? startIndexOverride : effectiveTracks.findIndex((t) => t.id === track.id);
        const offset = trackIdx >= 0 ? trackIdx : 0;
        const items = buildQueueItems();
        await invoke('extend_and_play_queue', {
          items,
          offset,
          startPositionMs: resumePosMs,
        });
        if (playlist) onPlaylistQueued?.(buildPlaylistOrigins(playlist, items), false);
        await refreshQueue();
      } else {
        // 'single' mode: load the track directly without changing the queue
        await invoke('load_file', { path: track.path });
        if (resumePosMs !== null) {
          await invoke('seek', { positionMs: resumePosMs, fade: false });
        }
        await invoke('play');
        await refreshQueue();
      }

      if (resumePosMs !== null) {
        showMessage(fmt(loc.notifications.resumedTrack, track.title, formatTime(resumePosMs)));
      } else {
        showMessage(fmt(loc.notifications.startedPlayback, track.title, track.artist));
      }

      // Linux desktop notification (libnotify / D-Bus)
      if (desktopNotificationsEnabled) {
        invoke('show_desktop_notification', {
          title: track.title,
          body: matchingAlbum?.title ? `${track.artist} • ${matchingAlbum.title}` : track.artist,
          icon: null,
        }).catch((e: unknown) => console.warn('Failed to show desktop notification:', errorMessage(e)));
      }

      // ListenBrainz Scrobbler
      setScrobbledTrackId(null);
      if (listenbrainzEnabled && listenbrainzToken) {
        invoke('submit_listenbrainz_playing_now', {
          token: listenbrainzToken,
          artist: track.artist,
          title: track.title,
          album: matchingAlbum?.title || null,
          durationMs: track.duration_ms || null,
        }).catch((e: unknown) => console.warn('ListenBrainz Playing Now error:', errorMessage(e)));
      }

      // Last.fm Scrobbler
      setLastfmScrobbledTrackId(null);
      if (lastfmEnabled && lastfmSessionKey) {
        invoke('lastfm_update_now_playing', {
          request: {
            session_key: lastfmSessionKey,
            artist: track.artist,
            track: track.title,
            album: matchingAlbum?.title || null,
            duration_sec: track.duration_ms ? Math.round(track.duration_ms / 1000) : null,
            timestamp: null,
            api_key: lastfmCustomKey.trim() || null,
            api_secret: lastfmCustomSecret.trim() || null,
          },
        }).catch((e: unknown) => console.warn('Last.fm Now Playing error:', errorMessage(e)));
      }

      // Auto ReplayGain: dynamic choice of album gain vs track gain
      if (replaygainMode === 'Auto') {
        const prevTrack = tracks.find((t) => t.id === activeTrackId);
        const isSameAlbum = prevTrack?.album_id != null && prevTrack.album_id === track.album_id;
        invoke('apply_auto_replaygain', {
          isSameAlbum,
          isShuffle: Boolean(queue.shuffle),
        }).catch((e: unknown) => console.warn('Auto ReplayGain error:', errorMessage(e)));
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      clearTimeout(safetyTimeout);
      isPlayingLibraryTrackRef.current = false;
    }
  });

  const handlePlayAlbum = useStableCallback((albumTracks: TrackRecord[], startIndex: number = 0) => {
    const sorted = [...albumTracks].sort(
      (a, b) => (a.disc_no || 1) - (b.disc_no || 1) || (a.track_no || 0) - (b.track_no || 0)
    );
    if (sorted.length > 0) {
      const target = sorted[startIndex] || sorted[0];
      void handlePlayLibraryTrack(target, sorted);
    }
  });

  const handleAddAlbumToQueue = useStableCallback(async (albumTracks: TrackRecord[]) => {
    const sorted = [...albumTracks].sort(
      (a, b) => (a.disc_no || 1) - (b.disc_no || 1) || (a.track_no || 0) - (b.track_no || 0)
    );
    if (sorted.length > 0) {
      try {
        await invoke('add_uris_to_queue', { uris: sorted.map((t) => t.path) });
        await refreshQueue();
        showMessage(fmt(loc.notifications.loadedTracksToQueueMsg, String(sorted.length)));
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      }
    }
  });

  // Shuffle and immediately play the whole library or the track context
  const handleShuffleAll = useStableCallback(async (sourceTracks?: TrackRecord[], playlist?: PlaylistRef) => {
    const albumTitleById = new Map(albums.map((a) => [a.id, a.title]));
    const pool = (sourceTracks && sourceTracks.length > 0)
      ? sourceTracks
      : (tracks.length > 0 ? (filteredTracks.length > 0 ? filteredTracks : tracks) : []);

    // The backend shuffles the whole filtered list; in memory there may be only the page on screen.
    if (!sourceTracks?.length && !playlist && buildCurrentTrackQuery) {
      try {
        const active = await invoke<QueueItem | null>('shuffle_library_query', {
          query: buildCurrentTrackQuery({ page: 1, page_size: 50 }),
        });
        if (!active) {
          showMessage(loc.library.empty || 'No tracks to play', true);
          return;
        }
        await refreshQueue();
        await invoke('set_shuffle', { enabled: true });
        setStatus((prev) => ({ ...prev, state: 'Playing' }));
        showMessage(fmt(loc.notifications.playingMsg, active.title));
        return;
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        return;
      }
    }

    if (pool.length === 0) {
      showMessage(loc.library.empty || 'No tracks to play', true);
      return;
    }

    const shuffled = pool.map((track, originalIndex) => ({ track, originalIndex }));
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const stamp = Date.now();
    const queueItems: QueueItem[] = shuffled.map(({ track: t }, idx) => ({
      id: `track-${t.id}-${stamp}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
      track_id: t.id,
      uri: t.path,
      title: t.title,
      artist: t.artist,
      album: (t.album_id != null ? albumTitleById.get(t.album_id) : undefined) || null,
      duration_ms: (t.duration_ms || 0) > 0 ? t.duration_ms! : 0,
    }));

    try {
      await invoke('set_queue', { items: queueItems, startIndex: 0 });
      await invoke('set_shuffle', { enabled: true });
      await invoke('play');
      onPlaylistQueued?.(
        playlist
          ? buildShuffledPlaylistOrigins(
              playlist,
              queueItems.map((item, idx) => ({
                id: item.id,
                trackId: item.track_id ?? null,
                originalIndex: shuffled[idx].originalIndex,
              })),
            )
          : new Map(),
        true,
      );
      await refreshQueue();
      setActiveTrackId(shuffled[0].track.id);
      setFilePath(shuffled[0].track.path);
      showMessage(
        loc.notifications.shuffledTracksCount
          ? fmt(loc.notifications.shuffledTracksCount, String(shuffled.length))
          : `🔀 Shuffled and started ${shuffled.length} tracks!`
      );
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Auralune signature profiles (mastering sound profiles)
  const handleApplySignatureProfile = useStableCallback(async (profileId: string) => {
    try {
      if (profileId === 'vocal_air') {
        await invoke('set_dsp_params', {
          engine: 'RubberBand',
          pitchSemitones: 0.0,
          tempoRatio: 1.0,
          rateRatio: 1.0,
        });
        const vocalBands = [0, 0, -1, 0, 0, 1.5, 2.5, 2.0, 1.5, 0];
        await invoke('set_equalizer_params', { enabled: true, bands: vocalBands });
        await invoke('set_stereo_widener', { active: true, amount: 0.35 });
        await invoke('set_limiter_enabled', { enabled: true });
        vinylSimulator.setEnabled(false);
        setStatus((prev) => ({
          ...prev,
          engine: 'RubberBand',
          pitch_semitones: 0.0,
          tempo_ratio: 1.0,
          rate_ratio: 1.0,
          equalizer_enabled: true,
          equalizer_bands: vocalBands,
        }));
        showMessage('🌸 Applied profile: Anime Vocal Air (clean vocals, wider stage)');
      } else if (profileId === 'lofi_tape') {
        await invoke('set_dsp_params', {
          engine: 'SoundTouch',
          pitchSemitones: -0.5,
          tempoRatio: 0.94,
          rateRatio: 0.94,
        });
        const tapeBands = [2.5, 2.0, 1.0, 0, 0, 0, -1.0, -2.0, -3.0, -4.0];
        await invoke('set_equalizer_params', { enabled: true, bands: tapeBands });
        await invoke('set_crossfeed_config', {
          config: { enabled: true, preset: 'Default', fcut_hz: 700, feed_tenth_db: 45 },
        });
        vinylSimulator.setEnabled(true);
        vinylSimulator.setMode('tape');
        vinylSimulator.setIntensity(0.32);
        setStatus((prev) => ({
          ...prev,
          engine: 'SoundTouch',
          pitch_semitones: -0.5,
          tempo_ratio: 0.94,
          rate_ratio: 0.94,
          equalizer_enabled: true,
          equalizer_bands: tapeBands,
        }));
        showMessage(loc.notifications.lofiPresetApplied);
      } else if (profileId === 'bit_perfect') {
        await invoke('set_dsp_params', {
          engine: 'Bypass',
          pitchSemitones: 0.0,
          tempoRatio: 1.0,
          rateRatio: 1.0,
        });
        await invoke('set_equalizer_params', { enabled: false, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
        await invoke('set_stereo_widener', { active: false, amount: 0.0 });
        await invoke('set_limiter_enabled', { enabled: false });
        await invoke('set_crossfeed_config', {
          config: { enabled: false, preset: 'Default', fcut_hz: 700, feed_tenth_db: 45 },
        });
        vinylSimulator.setEnabled(false);
        setStatus((prev) => ({
          ...prev,
          engine: 'Bypass',
          pitch_semitones: 0.0,
          tempo_ratio: 1.0,
          rate_ratio: 1.0,
          equalizer_enabled: false,
          equalizer_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        }));
        showMessage('🎧 Applied profile: Audiophile Bit-Perfect (passthrough without DSP)');
      } else if (profileId === 'nightcore') {
        await invoke('set_dsp_params', {
          engine: 'RubberBand',
          pitchSemitones: 2.0,
          tempoRatio: 1.25,
          rateRatio: 1.25,
        });
        const clubBands = [3.0, 2.5, 0, 0, 1.0, 1.5, 2.0, 3.0, 3.5, 2.0];
        await invoke('set_equalizer_params', { enabled: true, bands: clubBands });
        await invoke('set_limiter_enabled', { enabled: true });
        await invoke('set_stereo_widener', { active: true, amount: 0.40 });
        vinylSimulator.setEnabled(false);
        setStatus((prev) => ({
          ...prev,
          engine: 'RubberBand',
          pitch_semitones: 2.0,
          tempo_ratio: 1.25,
          rate_ratio: 1.25,
          equalizer_enabled: true,
          equalizer_bands: clubBands,
        }));
        showMessage('⚡ Applied profile: Nightcore Club Anthem (+2 st, 1.25x, Limiter)');
      } else if (profileId === 'slowed') {
        await invoke('set_dsp_params', {
          engine: 'RubberBand',
          pitchSemitones: -1.5,
          tempoRatio: 0.84,
          rateRatio: 0.84,
        });
        const ambientBands = [2.5, 2.0, 1.0, 0, 0, 0, -1.0, -1.5, -2.0, -2.5];
        await invoke('set_equalizer_params', { enabled: true, bands: ambientBands });
        await invoke('set_stereo_widener', { active: true, amount: 0.55 });
        vinylSimulator.setEnabled(false);
        setStatus((prev) => ({
          ...prev,
          engine: 'RubberBand',
          pitch_semitones: -1.5,
          tempo_ratio: 0.84,
          rate_ratio: 0.84,
          equalizer_enabled: true,
          equalizer_bands: ambientBands,
        }));
        showMessage('🌌 Applied profile: Ambient Slowed & Space (0.84x, -1.5 st, Wide M/S)');
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Save a bookmark for the active track
  const handleSaveBookmark = useStableCallback(async () => {
    if (!activeTrackId) {
      showMessage(loc.notifications.firstSelectTrack, true);
      return;
    }
    const positionMs = currentPositionMs(status.position_ms);
    try {
      await invoke('save_bookmark', {
        trackId: activeTrackId,
        positionMs,
      });
      setCurrentBookmark(positionMs);
      showMessage(fmt(loc.notifications.bookmarkSaved, formatTimeMs(positionMs)));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Delete a bookmark for the active track
  const handleDeleteBookmark = useStableCallback(async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!activeTrackId) return;
    try {
      await invoke('delete_bookmark', { trackId: activeTrackId });
      setCurrentBookmark(null);
      showMessage(loc.player.bookmarkDeleted);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Jump to a saved bookmark
  const handleJumpToBookmark = useStableCallback(async (pos: number) => {
    await handleSeek(pos);
    showMessage(fmt(loc.player.bookmarkJump, formatTime(pos)));
  });

  // Reset the track's play count
  const handleResetTrackPlays = useStableCallback(async (trackId: number) => {
    try {
      await invoke('reset_track_plays', { trackId });
      setTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? { ...t, play_count: 0, last_played_at: null }
            : t
        )
      );
      if (statsModalTrack && statsModalTrack.id === trackId) {
        setStatsModalTrack((prev: TrackStatsData | null) => (prev ? { ...prev, play_count: 0, last_played_at: null } : null));
      }
      showMessage(loc.notifications.trackStatsReset);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Open the parent folder
  const handleOpenContainingFolder = useStableCallback(async (rawPath: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!rawPath) return;
    try {
      const folder = await invoke<string>('open_containing_folder', { filePath: rawPath });
      showMessage(fmt(loc.notifications.openedFolder, folder));
    } catch (err: unknown) {
      console.error('Failed to open containing folder:', errorMessage(err));
      showMessage(fmt(loc.notifications.openFolderError, errorMessage(err)), true);
    }
  });

  // Set the star rating (0-5)
  const handleSetTrackRating = useStableCallback(async (trackId: number, rating: number) => {
    try {
      await invoke('set_track_rating', { trackId, rating });
      setTracks((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, rating } : t))
      );
    } catch (err: unknown) {
      console.error('Failed to save the track rating:', errorMessage(err));
    }
  });

  // Toggle a favourite (Favorites ❤️)
  const handleToggleFavorite = useStableCallback(async (trackId: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      const isFav = await invoke<boolean>('toggle_favorite', { trackId });
      setTracks((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, is_favorite: isFav } : t))
      );
      showMessage(isFav ? loc.notifications.addedFavorite : loc.notifications.removedFavorite);
    } catch (err: unknown) {
      console.error('Failed to toggle the favourite:', errorMessage(err));
    }
  });

  return {
    handleLoadFile,
    handleLoadAndPlay,
    handlePickFiles,
    handleDropPaths,
    handlePlayLibraryTrack,
    handlePlayAlbum,
    handleAddAlbumToQueue,
    handleShuffleAll,
    handleApplySignatureProfile,
    handleSaveBookmark,
    handleDeleteBookmark,
    handleJumpToBookmark,
    handleResetTrackPlays,
    handleOpenContainingFolder,
    handleSetTrackRating,
    handleToggleFavorite,
  };
}
