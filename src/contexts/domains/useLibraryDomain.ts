import { useCallback, useEffect, useState } from 'react';
import { useDownloadsManager } from '../../hooks/useDownloadsManager';
import type { useLibraryManager } from '../../hooks/useLibraryManager';
import { useLibraryPlaybackActions } from '../../hooks/useLibraryPlaybackActions';
import type { useModalManager } from '../../hooks/useModalManager';
import { useMusicBrainzManager } from '../../hooks/useMusicBrainzManager';
import type { usePlaylistManager } from '../../hooks/usePlaylistManager';
import { useProfileBackup } from '../../hooks/useProfileBackup';
import { useSearchIntegrations } from '../../hooks/useSearchIntegrations';
import type { AppTab } from '../../types/navigation';
import { joinManagers } from '../joinManagers';
import type { DspDomain } from './useDspDomain';
import type { PlaybackDomain } from './usePlaybackDomain';
import type { PreferencesDomain } from './usePreferencesDomain';

export interface UseLibraryDomainOptions {
  activeTab: AppTab;
  preferences: PreferencesDomain;
  modals: ReturnType<typeof useModalManager>;
  library: ReturnType<typeof useLibraryManager>;
  playlists: ReturnType<typeof usePlaylistManager>;
  dsp: DspDomain;
  playback: PlaybackDomain;
}

export function useLibraryDomain({ activeTab, preferences, modals, library, playlists, dsp, playback }: UseLibraryDomainOptions) {
  const { showMessage, loc } = preferences;
  const { tracks, setTracks, albums, setAlbums, loadLibrary } = library;
  const { status, refreshQueue } = playback;
  // The radio station of the playback domain is the one that counts, see `usePlaybackDomain`.
  const { currentRadioStation: _chosenStation, ...playlistManager } = playlists;

  const libraryActions = useLibraryPlaybackActions({
    tracks,
    setTracks,
    albums,
    queue: playback.queue,
    refreshQueue,
    albumPlaybackMode: preferences.albumPlaybackMode,
    onPlaylistQueued: playlists.recordQueueOrigins,
    activeTrackId: playback.activeTrackId,
    setActiveTrackId: playback.setActiveTrackId,
    setFilePath: playback.setFilePath,
    status,
    setStatus: playback.setStatus,
    trackDirectCover: playback.trackDirectCover,
    desktopNotificationsEnabled: preferences.desktopNotificationsEnabled,
    replaygainMode: dsp.replaygainMode,
    listenbrainzEnabled: preferences.listenbrainzEnabled,
    listenbrainzToken: preferences.listenbrainzToken,
    setScrobbledTrackId: preferences.setScrobbledTrackId,
    lastfmEnabled: preferences.lastfmEnabled,
    lastfmSessionKey: preferences.lastfmSessionKey,
    lastfmCustomKey: preferences.lastfmCustomKey,
    lastfmCustomSecret: preferences.lastfmCustomSecret,
    setLastfmScrobbledTrackId: preferences.setLastfmScrobbledTrackId,
    setCurrentBookmark: playback.setCurrentBookmark,
    handleSeek: playback.handleSeek,
    handleScanPaths: library.handleScanPaths,
    filteredTracks: library.filteredTracks,
    buildCurrentTrackQuery: library.buildCurrentTrackQuery,
    statsModalTrack: modals.statsModalTrack,
    setStatsModalTrack: modals.setStatsModalTrack,
    showMessage,
    loc,
  });

  const musicBrainz = useMusicBrainzManager({
    setAlbums,
    loadLibrary,
    showMessage,
    loc,
    status,
    albums,
    currentAlbum: playback.currentAlbum,
    currentPlayingTrack: playback.currentPlayingTrack,
    setTrackDirectCover: playback.setTrackDirectCover,
  });

  const backup = useProfileBackup({
    importTitle: loc.settings.importBackupBtn,
    errorPrefix: loc.common.errorPrefix,
    refreshPlaylists: playlists.refreshPlaylists,
    loadLibrary,
    showMessage,
  });

  // The streaming services are asked for the first time when the Search tab opens.
  const [hasOpenedSearch, setHasOpenedSearch] = useState(false);
  useEffect(() => {
    if (activeTab === 'search') setHasOpenedSearch(true);
  }, [activeTab]);
  const searchManager = useSearchIntegrations({
    enabled: hasOpenedSearch,
    albumPlaybackMode: preferences.albumPlaybackMode,
    refreshQueue,
    refreshStatus: playback.refreshStatus,
    showMessage,
  });

  const { handleLoadAndPlay } = libraryActions;
  const { addUrisToQueue } = playback;
  const downloadsManager = useDownloadsManager({
    visible: activeTab === 'downloads',
    onLibraryUpdated: loadLibrary,
    onPlayTrack: libraryActions.handlePlayLibraryTrack,
    onPlayPath: useCallback((path: string) => void handleLoadAndPlay(path), [handleLoadAndPlay]),
    onAddToQueue: playback.addTrackToQueue,
    onAddTrackNext: playback.addTrackNextToQueue,
    onAddUriToQueue: useCallback((path: string) => addUrisToQueue([path]), [addUrisToQueue]),
  });

  const handleTrackKeyBpmUpdated = useCallback((trackId: number, bpm: number, keyName: string) => {
    setTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, bpm, initial_key: keyName } : t)));
  }, [setTracks]);

  return joinManagers([
    library,
    playlistManager,
    libraryActions,
    musicBrainz,
    backup,
    { searchManager, downloadsManager, handleTrackKeyBpmUpdated },
  ]);
}

export type LibraryDomain = ReturnType<typeof useLibraryDomain>;
