import { useCurrentTrackInfo } from '../../hooks/useCurrentTrackInfo';
import { useInfinityQueue } from '../../hooks/useInfinityQueue';
import type { useLibraryManager } from '../../hooks/useLibraryManager';
import type { useModalManager } from '../../hooks/useModalManager';
import { usePlaybackController } from '../../hooks/usePlaybackController';
import { usePlaybackQueue } from '../../hooks/usePlaybackQueue';
import type { usePlaylistManager } from '../../hooks/usePlaylistManager';
import { usePracticeMode } from '../../hooks/usePracticeMode';
import { useShallowMemo } from '../../hooks/useShallowMemo';
import { useSleepTimer } from '../../hooks/useSleepTimer';
import { useTranscodeManager } from '../../hooks/useTranscodeManager';
import { fmt } from '../../utils/fmt';
import { resolveActiveRadioStation } from '../../utils/radioStation';
import { joinManagers } from '../joinManagers';
import type { DspDomain } from './useDspDomain';
import type { PlayerState } from './usePlayerState';
import type { PreferencesDomain } from './usePreferencesDomain';

export interface UsePlaybackDomainOptions {
  player: PlayerState;
  preferences: PreferencesDomain;
  modals: ReturnType<typeof useModalManager>;
  library: ReturnType<typeof useLibraryManager>;
  playlists: ReturnType<typeof usePlaylistManager>;
  dsp: DspDomain;
}

export function usePlaybackDomain({ player, preferences, modals, library, playlists, dsp }: UsePlaybackDomainOptions) {
  const { status, setStatus, filePath, setFilePath, activeTrackId, setActiveTrackId } = player;
  const { showMessage, loc, language } = preferences;
  const { tracks, setTracks, albums, setAlbums, loadLibrary } = library;

  const queueManager = usePlaybackQueue({
    onNotify: showMessage,
    onTrackSelected: ({ uri, trackId, title }) => {
      if (uri) setFilePath(uri);
      if (trackId) setActiveTrackId(trackId);
      setStatus((prev) => ({ ...prev, state: 'Playing' }));
      showMessage(fmt(loc.notifications.playingMsg, title));
    },
    albums,
    loc,
    onPlaylistSaved: playlists.refreshPlaylists,
  });
  const { queue, refreshQueue } = queueManager;

  const controller = usePlaybackController({
    status,
    setStatus,
    setFilePath,
    activeTrackId,
    setActiveTrackId,
    queue,
    refreshQueue,
    onQueueStatusSync: queueManager.syncQueueFromStatus,
    onRefreshShuffleOrder: queueManager.refreshShuffleOrder,
    seekFadeEnabled: dsp.seekFadeEnabled,
    instantVolume: preferences.instantVolume,
    tracks,
    setTracks,
    albums,
    setReplaygainStatus: dsp.setReplaygainStatus,
    listenbrainzEnabled: preferences.listenbrainzEnabled,
    listenbrainzToken: preferences.listenbrainzToken,
    scrobbledTrackId: preferences.scrobbledTrackId,
    setScrobbledTrackId: preferences.setScrobbledTrackId,
    lastfmEnabled: preferences.lastfmEnabled,
    lastfmSessionKey: preferences.lastfmSessionKey,
    lastfmCustomKey: preferences.lastfmCustomKey,
    lastfmCustomSecret: preferences.lastfmCustomSecret,
    lastfmScrobbledTrackId: preferences.lastfmScrobbledTrackId,
    setLastfmScrobbledTrackId: preferences.setLastfmScrobbledTrackId,
    showMessage,
    loc,
  });
  const { loopPointA, loopPointB } = controller;

  // The chosen station counts only while the engine plays a stream: after a switch to the
  // library or a stem project it must not mask the track.
  const currentRadioStation = resolveActiveRadioStation(playlists.currentRadioStation, status.current_track?.uri);
  const trackInfo = useCurrentTrackInfo({
    tracks,
    albums,
    status,
    filePath,
    activeTrackId,
    trackDirectCover: player.trackDirectCover,
    setTrackDirectCover: player.setTrackDirectCover,
    currentRadioStation,
    libraryVersion: library.libraryVersion,
    loc,
  });
  const { currentPlayingTrack } = trackInfo;

  const practice = useShallowMemo(
    usePracticeMode({
      status,
      setStatus,
      loopPointA,
      loopPointB,
      loopRestartRef: controller.loopRestartRef,
      ownDspRef: dsp.ownDspRef,
      handleSeekCommit: controller.handleSeekCommit,
      trackId: currentPlayingTrack?.id ?? activeTrackId,
      trackUri: status.current_track?.uri ?? filePath ?? null,
      trackBpm: trackInfo.activeTrackKeyBpm.bpm,
      showMessage,
      loc,
    }),
  );
  const infinityQueue = useInfinityQueue({
    status,
    queue,
    currentPlayingTrack,
    tracks,
    albums,
    refreshQueue,
    showMessage,
    loc,
  });
  const sleepTimer = useSleepTimer({ statusRef: controller.statusRef, filePath, showMessage, loc });
  const transcode = useShallowMemo(
    useTranscodeManager({
      filePath,
      setFilePath,
      currentPlayingTrack,
      status,
      loopPointA,
      loopPointB,
      currentTrackBookmarks: controller.currentTrackBookmarks,
      activeTrackId,
      reverbEnabled: dsp.reverbEnabled,
      reverbLevel: dsp.reverbLevel,
      language,
      loc,
      t: loc,
      showMessage,
      isExportOpen: modals.isExportOpen,
      setIsExportOpen: modals.setIsExportOpen,
      refreshTrackBookmarks: controller.refreshTrackBookmarks,
      handleAddTrackToQueue: queueManager.addTrackToQueue,
      loadLibrary,
      setTracks,
      setAlbums,
    }),
  );

  return joinManagers([
    player,
    queueManager,
    controller,
    trackInfo,
    infinityQueue,
    sleepTimer,
    { currentRadioStation, practice, transcode },
  ]);
}

export type PlaybackDomain = ReturnType<typeof usePlaybackDomain>;
