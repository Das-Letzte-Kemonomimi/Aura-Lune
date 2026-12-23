import type { AppTab, NowPlayingVisualMode } from './types/navigation';
import { isMainTab, isNowPlayingVisualMode, isSettingsRedirectTab } from './types/navigation';
import { usePlaylistManager } from './hooks/usePlaylistManager';
import { useTranscodeManager } from './hooks/useTranscodeManager';
import { useHotkeysManager } from './hooks/useHotkeysManager';
import { useThemeManager } from './hooks/useThemeManager';
import { useMusicBrainzManager } from './hooks/useMusicBrainzManager';
import { useInfinityQueue } from './hooks/useInfinityQueue';
import { useScrobblerManager } from './hooks/useScrobblerManager';
import { useSessionManager } from './hooks/useSessionManager';
import { useAudioSettings } from './hooks/useAudioSettings';
import { useLibraryManager } from './hooks/useLibraryManager';
import { usePlaybackController } from './hooks/usePlaybackController';
import { usePracticeMode } from './hooks/usePracticeMode';
import { useSearchIntegrations } from './hooks/useSearchIntegrations';
import { useDownloadsManager } from './hooks/useDownloadsManager';
import { useDspManager } from './hooks/useDspManager';
import { useSoundProfiles } from './hooks/useSoundProfiles';
import { useBitPerfectReset } from './hooks/useBitPerfectReset';
import { useModalManager } from './hooks/useModalManager';
import { usePlaybackQueue } from './hooks/usePlaybackQueue';
import { useCurrentTrackInfo } from './hooks/useCurrentTrackInfo';
import { resolveActiveRadioStation } from './utils/radioStation';
import { useLibraryPlaybackActions } from './hooks/useLibraryPlaybackActions';
import { useAudioMasteringEffects } from './hooks/useAudioMasteringEffects';
import { useVolumeUnit } from './hooks/useVolumeUnit';
import { useAppBootstrap } from './hooks/useAppBootstrap';
import { useMainRouterProps } from './hooks/useMainRouterProps';
import { AppModalsContainer } from './components/modals/AppModalsContainer';
import { useAppModalsProps } from './components/modals/useAppModalsProps';
import { buildExportFormProps } from './components/modals/exportModalProps';
import { MainContentRouter } from './components/layout/MainContentRouter';
import { AppHeader } from './components/layout/AppHeader';
import { useAppHeaderProps } from './components/layout/useAppHeaderProps';
import { BottomPlaybackDock } from './components/layout/BottomPlaybackDock';
import { useBottomPlaybackDockProps } from './components/layout/useBottomPlaybackDockProps';
import { usePlayerBarLayoutAttribute } from './hooks/usePlayerBarLayout';
import { useNowPlayingNavigation } from './hooks/useNowPlayingNavigation';
import { BackgroundLayer } from './components/layout/BackgroundLayer';
import { DragDropOverlay } from './components/layout/DragDropOverlay';
import { QueueDrawer } from './components/layout/QueueDrawer';
import { StartupSplash } from './components/layout/StartupSplash';
import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';

import { loadAppSettingsModal } from './views/settings/loadAppSettingsModal';

import { currentPositionMs } from './state/livePlayback';
import { TAPE_TYPES, type TapeType } from './components/player/tapeThemes';
import { MiniPlayerWidget } from './components/player/MiniPlayerWidget';
import { AnimeAmbienceFX } from './components/player/AnimeAmbienceFX';
import { VolumeOsd } from './components/player/VolumeOsd';

import { useAmbienceMode, useAmbienceOpacity } from './hooks/useAmbienceMode';
import { useAppPreferences } from './hooks/useAppPreferences';
import { usePlayerTab, type PlayerTab } from './hooks/usePlayerTab';
import { useVisualizerMode } from './hooks/useVisualizerMode';
import { getTranslations } from './i18n';
import { useLanguage } from './hooks/useLanguage';
import type { PlaybackStatus } from './types/playback';
import { DEFAULT_PLAYBACK_STATUS } from './types/player';
import type {
  AlbumRecord,
} from './types/library';
import { formatTime, formatTimeMs } from './utils/timeFormat';
import { BackgroundExportBadge } from './components/layout/BackgroundExportBadge';
import { BackgroundScanBadge } from './components/layout/BackgroundScanBadge';
import { useSleepTimer } from './hooks/useSleepTimer';
import { useProfileBackup } from './hooks/useProfileBackup';
import { useMiniPlayer } from './hooks/useMiniPlayer';
import { cn } from './utils/cn';
import { fmt } from './utils/fmt';
import { parseOneOf, usePersistedState } from './hooks/usePersistedState';
import { resolveActiveTabAfterNavVisibilityChange, useNavTabs } from './hooks/useNavTabs';
import { useToasts } from './hooks/useToasts';
import { useUpdateManager } from './hooks/useUpdateManager';
import { usePlaybackErrorToasts } from './hooks/usePlaybackErrorToasts';
import { useToolMissingToasts } from './hooks/useToolMissingToasts';
import { Toaster } from './components/ui';

const AppSettingsModal = lazy(loadAppSettingsModal);
const BigScreenHost = lazy(() => import('./views/player/BigScreenHost').then((m) => ({ default: m.BigScreenHost })));

export default function App() {
  const [filePath, setFilePath] = useState('');
  const [status, setStatus] = useState<PlaybackStatus>(DEFAULT_PLAYBACK_STATUS);

  // UI language (`useLanguage`): English by default, saved when the listener picks another
  const { language, setLanguage, changeLanguage } = useLanguage();
  const loc = getTranslations(language);
  const t = loc;

  const [activeTrackId, setActiveTrackId] = useState<number | null>(null);

  // Message queue (useToasts): a stable `showMessage` for hooks and a separate timer
  // for each message. Info messages are deliberately dropped; only errors are shown.
  const { toasts, showMessage, dismiss: dismissToast } = useToasts();
  const updateManager = useUpdateManager();
  usePlaybackErrorToasts(showMessage);
  useToolMissingToasts(showMessage, loc);

  const mainContentRef = useRef<HTMLElement | null>(null);

  // Audio library, filters, sorting and scanner (useLibraryManager)
  const [activeTab, setActiveTab] = useState<AppTab>('player');
  const libraryManager = useLibraryManager({
    mainContentRef,
    status,
    setStatus,
    setFilePath,
    setActiveTrackId,
    showMessage,
    loc,
    isLibraryActive: activeTab === 'library',
  });
  const {
    tracks,
    setTracks,
    albums,
    setAlbums,
    librarySearchInputRef,
    filteredTracks,
    setIsScanFolderOpen,
    coverSyncProgress,
    handleTriggerBackgroundCoverFetch,
    loadLibrary,
    handleScanPaths,
  } = libraryManager;

  // Audio devices, ReplayGain, Crossfeed and Silence Trimming (useAudioSettings)
  const audioSettings = useAudioSettings({
    showMessage,
    loc,
    loadLibrary,
    setTracks,
  });
  const {
    refreshDevices,
    replaygainMode,
    setReplaygainStatus,
    seekFadeEnabled,
    handleToggleSeekFade,
    eqAutoStartup,
    handleToggleEqAutoStartup,
  } = audioSettings;

  // All dialogs, modals and drawers in one place (useModalManager)
  const modalManager = useModalManager();
  const {
    isSettingsOpen,
    setIsSettingsOpen,
    isExportOpen,
    setIsExportOpen,
    openAddToPlaylist,
    settingsTab,
    setSettingsTab,
    setIsQuickLoadOpen,
    setIsShortcutsModalOpen,
    setCoverPickerState,
    setIsCommandPaletteOpen,
    setStatsModalTrack,
    setCreateStemProjectTrack,
    setIsCreateStemProjectOpen,
    setIsSaveQueueModalOpen,
  } = modalManager;


  const handleOpenCoverPicker = useCallback((album: AlbumRecord) => {
    setCoverPickerState({
      isOpen: true,
      albumId: album.id,
      title: album.title,
      artist: album.album_artist,
    });
  }, [setCoverPickerState]);

  // DSP engines, EQ, reverb and vibe profiles (useDspManager)
  const dspManager = useDspManager({
    status,
    setStatus,
    showMessage,
    loc,
  });
  const {
    reverbEnabled,
    reverbLevel,
    handlePitchChange,
    handleTempoChange,
    handleResetDsp,
  } = dspManager;

  // The sound remembered for each output device
  const soundProfiles = useSoundProfiles({
    audio: audioSettings,
    adoptEqualizer: dspManager.adoptEqualizer,
    settingsRestored: audioSettings.settingsRestoredRef,
    showMessage,
    loc,
  });

  // Now Playing visual mode: cover, hi-fi vinyl, reel-to-reel/cassette or analog VU meter
  const [nowPlayingVisualMode, handleSelectNowPlayingVisualMode] = usePersistedState<NowPlayingVisualMode>(
    'auralune_nowplaying_visual_mode',
    'cover',
    { parse: (raw) => (isNowPlayingVisualMode(raw) ? raw : undefined) },
  );

  // Visual parameters: vinyl RPM, tape speed, tape type
  const [vinylRpm, handleSelectVinylRpm] = usePersistedState<33 | 45>('auralune_vinyl_rpm', 33, {
    parse: (raw) => (raw === '33' ? 33 : raw === '45' ? 45 : undefined),
  });
  const [tapeSpeed, handleSelectTapeSpeed] = usePersistedState<'7.5' | '3.75'>('auralune_tape_speed', '7.5', {
    parse: parseOneOf(['7.5', '3.75'] as const),
  });
  const [tapeType, handleSelectTapeType] = usePersistedState<TapeType>('auralune_tape_type', 'TYPE_II', {
    parse: parseOneOf(TAPE_TYPES),
  });

  const [hasOpenedSearch, setHasOpenedSearch] = useState(false);

  useEffect(() => {
    if (activeTab === 'search') {
      setHasOpenedSearch(true);
    }
  }, [activeTab]);

  const preferences = useAppPreferences({ showMessage, loc: t });
  const {
    setCloseToTray,
    setAutoFetchCoversBg,
    setListeningHistoryEnabledState,
    setDesktopNotificationsEnabledState,
    albumPlaybackMode,
    volumeOsdPosition,
    instantVolume,
    desktopNotificationsEnabled,
  } = preferences;

  // Smooth crossfade and advanced DSP / mastering effects (useAudioMasteringEffects)
  const masteringEffects = useAudioMasteringEffects({
    status,
    setStatus,
    showMessage,
    loc,
  });
  const {
    crossfadeDuration,
    setCrossfadeDuration,
    setBassBoost,
    stereoWidenerActive,
    setStereoWidenerActive,
    stereoWidenerAmount,
    setStereoWidenerAmount,
    setLimiterEnabled,
    handleCrossfadeDurationChange,
  } = masteringEffects;


  const {
    volumeUnit,
    handleSetVolumeUnit,
    handleToggleVolumeUnit,
    volumeCurve,
    handleSetVolumeCurve,
    formatVolumeValue,
  } = useVolumeUnit({ loc: t, showMessage });

  // Active cover override (for live radio streams / direct URLs)
  const [trackDirectCover, setTrackDirectCover] = useState<string | null>(null);

  // PLAYLISTS & RADIO
  // ============================================
  const playlistManager = usePlaylistManager({
    language,
    loc,
    t: loc,
    showMessage,
    setTrackDirectCover,
    setActiveTrackId,
  });
  const {
    playlists,
    currentRadioStation: storedRadioStation,
    refreshPlaylists,
    setShowPlaylistModal,
  } = playlistManager;
  // The station kept in UI state is active only while the engine plays a stream
  // (after switching to the library / a stem project it must not mask the track).
  const currentRadioStation = resolveActiveRadioStation(storedRadioStation, status.current_track?.uri);

  // Playback queue, reorder, columns and drag and drop (usePlaybackQueue)
  const playbackQueue = usePlaybackQueue({
    onNotify: showMessage,
    onTrackSelected: ({ uri, trackId, title }) => {
      if (uri) setFilePath(uri);
      if (trackId) setActiveTrackId(trackId);
      setStatus((prev) => ({ ...prev, state: 'Playing' }));
      showMessage(fmt(t.notifications.playingMsg, title));
    },
    albums,
    loc,
    onPlaylistSaved: refreshPlaylists,
  });
  const {
    queue,
    isQueueOpen,
    setIsQueueOpen,
    refreshQueue,
    refreshShuffleOrder,
    syncQueueFromStatus,
    playQueueIndex: handlePlayQueueIndex,
    removeFromQueue: handleRemoveFromQueue,
    moveQueueItem: handleMoveQueueItem,
    clearQueue: handleClearQueue,
    addTrackToQueue: handleAddTrackToQueue,
  } = playbackQueue;

  // Themes and scale (useThemeManager)
  const themeManager = useThemeManager({
    showMessage,
    loc,
  });
  const {
    uiScale,
    layoutMaxWidth,
    handleIncreaseScale,
    handleDecreaseScale,
    handleResetScale,
    themeOverlay,
    themeBlur,
    themeBgImage,
    customBgPath,
    setCustomBgPath,
    loadThemes,
    handleSelectIconStyle,
    applyWallpaperFromPath,
    handlePickWallpaperFromDisk,
    handleWallpaperDrop,
    handleUploadBgImage,
    handleRemoveBgImage,
    handleThemeOverlayChange,
    handleThemeBlurChange,
    handleExportTheme,
    handleImportTheme,
  } = themeManager;

  // Scrobbler Manager (Discord RPC, Last.fm, ListenBrainz)
  const scrobblerManager = useScrobblerManager({
    isDiscordStatusShown: isSettingsOpen && settingsTab === 'integrations',
    showMessage,
    loc,
  });
  const {
    discordRpcEnabled,
    discordRpcConnected,
    discordClientId,
    handleToggleDiscordRpc,
    handleSaveDiscordClientId,
    listenbrainzToken,
    listenbrainzEnabled,
    scrobbledTrackId,
    setScrobbledTrackId,
    lastfmSessionKey,
    lastfmEnabled,
    lastfmCustomKey,
    lastfmCustomSecret,
    lastfmScrobbledTrackId,
    setLastfmScrobbledTrackId,
  } = scrobblerManager;

  // Transport, A-B loop, bookmarks and player status polling (usePlaybackController)
  const playbackController = usePlaybackController({
    status,
    setStatus,
    setFilePath,
    activeTrackId,
    setActiveTrackId,
    queue,
    refreshQueue,
    onQueueStatusSync: syncQueueFromStatus,
    onRefreshShuffleOrder: refreshShuffleOrder,
    seekFadeEnabled,
    instantVolume,
    tracks,
    setTracks,
    albums,
    setReplaygainStatus,
    listenbrainzEnabled,
    listenbrainzToken,
    scrobbledTrackId,
    setScrobbledTrackId,
    lastfmEnabled,
    lastfmSessionKey,
    lastfmCustomKey,
    lastfmCustomSecret,
    lastfmScrobbledTrackId,
    setLastfmScrobbledTrackId,
    showMessage,
    loc,
  });
  const {
    handlePlayPause,
    handleSeek,
    handleSeekCommit,
    handleVolumeChange,
    handleToggleMute,
    handleNext,
    handlePrevious,
    handleCycleLoopMode,
    handleToggleShuffle,
    loopPointA,
    setLoopPointA,
    loopPointB,
    setLoopPointB,
    setCurrentBookmark,
    currentTrackBookmarks,
    refreshTrackBookmarks,
    refreshStatus,
    statusRef,
  } = playbackController;

  const searchManager = useSearchIntegrations({
    enabled: hasOpenedSearch,
    albumPlaybackMode,
    refreshQueue,
    refreshStatus,
    showMessage,
  });

  // Dynamic app version (from package.json / Cargo.toml)
  const [appVersion, setAppVersion] = useState<string>(
    typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.1.3'
  );

  // Panel under the Now Playing stage (queue or lyrics)
  const [playerTab, setPlayerTab] = usePlayerTab();
  const [revealPlayerPanel, setRevealPlayerPanel] = useState(false);
  const openPlayerPanel = useCallback((tab: PlayerTab) => {
    setPlayerTab(tab);
    setRevealPlayerPanel(true);
    setActiveTab('player');
  }, [setPlayerTab]);
  const openLyrics = useCallback(() => openPlayerPanel('lyrics'), [openPlayerPanel]);
  const onPlayerPanelRevealed = useCallback(() => setRevealPlayerPanel(false), []);
  const openPlayer = useCallback(() => {
    setActiveTab('player');
    mainContentRef.current?.scrollTo?.({ top: 0 });
  }, []);
  const { showNext: showNextVisualizer } = useVisualizerMode();
  const playerBarLayout = usePlayerBarLayoutAttribute();

  // Floating desktop lyrics widget (Desktop Lyrics Overlay)
  // By design the widget does not start on its own when the app starts;
  // the user decides in the UI when to show or hide it.
  const [showDesktopLyrics, setShowDesktopLyrics] = useState<boolean>(false);

  const toggleDesktopLyrics = useCallback(() => {
    setShowDesktopLyrics((prev) => !prev);
  }, []);

  // Mini-player state (Floating PiP Widget)
  const { isMiniPlayer, toggleMiniPlayer } = useMiniPlayer({ showMessage, errorPrefix: t.common.errorPrefix });

  // Anime ambient effects (Sakura Petals / Cyberpunk Rain / Meteors / Matrix / Momiji)
  const [ambienceOpacity] = useAmbienceOpacity();
  const { ambienceMode, setAmbienceMode, selectAmbienceMode } = useAmbienceMode();

  // Kiosk / Big Screen Now Playing full-screen mode
  const [isBigScreen, setIsBigScreen] = useState(false);

  // The mini player replaces the whole window, so Big Screen would still be open behind it.
  useEffect(() => {
    if (isMiniPlayer) setIsBigScreen(false);
  }, [isMiniPlayer]);

  // The bottom player bar takes over once the transport of the stage is out of view.
  const [isTransportVisible, setIsTransportVisible] = useState(true);
  const isPlayerScrolledDown = activeTab === 'player' && !isTransportVisible;

  /** T: queue and lyrics swap on Now Playing; from any other view the lyrics open there. */
  const handleToggleLyrics = useCallback(() => {
    if (isBigScreen) return;
    openPlayerPanel(activeTab === 'player' && playerTab === 'lyrics' ? 'queue' : 'lyrics');
  }, [activeTab, isBigScreen, openPlayerPanel, playerTab]);
  /** The queue is a tab of Now Playing and a drawer everywhere else. */
  const handleShowQueue = useCallback(() => {
    if (isBigScreen) return;
    setIsQueueOpen((prev) => activeTab !== 'player' && !prev);
    if (activeTab === 'player') openPlayerPanel('queue');
  }, [activeTab, isBigScreen, openPlayerPanel, setIsQueueOpen]);

  // Current track, album cover, DSP parameters and waveform (useCurrentTrackInfo)
  const {
    currentPlayingTrack,
    currentAlbum,
    activeTrackKeyBpm,
    dspCombination,
    dspBadgeTitle,
    currentCover,
    isCoverLoading,
    cleanLiveTitle,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    trackWaveformPeaks,
    trackWaveformBands,
    isWaveformLoading,
  } = useCurrentTrackInfo({
    tracks,
    albums,
    status,
    filePath,
    activeTrackId,
    trackDirectCover,
    setTrackDirectCover,
    currentRadioStation,
    loc,
  });

  // Practice mode: tempo ramp, count-in and metronome over the A-B loop
  const practice = usePracticeMode({
    status,
    setStatus,
    loopPointA,
    loopPointB,
    loopRestartRef: playbackController.loopRestartRef,
    ownDspRef: dspManager.ownDspRef,
    handleSeekCommit,
    trackId: currentPlayingTrack?.id ?? activeTrackId,
    trackUri: status.current_track?.uri ?? filePath ?? null,
    trackBpm: activeTrackKeyBpm.bpm,
    showMessage,
    loc,
  });

  // Library playback actions, file operations, bookmarks and sound profiles (useLibraryPlaybackActions)
  const libraryActions = useLibraryPlaybackActions({
    tracks,
    setTracks,
    albums,
    queue,
    refreshQueue,
    albumPlaybackMode,
    onPlaylistQueued: playlistManager.recordQueueOrigins,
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
    buildCurrentTrackQuery: libraryManager.buildCurrentTrackQuery,
    statsModalTrack: modalManager.statsModalTrack,
    setStatsModalTrack,
    showMessage,
    loc,
  });
  const {
    handlePickFiles,
    handleDropPaths,
    handlePlayLibraryTrack,
    handleApplySignatureProfile,
    handleOpenContainingFolder,
  } = libraryActions;

  // Automatically redirect old tabs to the Settings window
  useEffect(() => {
    if (isSettingsRedirectTab(activeTab)) {
      setSettingsTab(activeTab);
      setIsSettingsOpen(true);
      setActiveTab('player');
    }
  }, [activeTab, setIsSettingsOpen, setSettingsTab]);

  // If the user hides the currently active view in Settings, return to Now Playing immediately.
  const { hiddenTabs } = useNavTabs();
  const prevHiddenTabsRef = useRef(hiddenTabs);
  useEffect(() => {
    const prev = prevHiddenTabsRef.current;
    prevHiddenTabsRef.current = hiddenTabs;
    const nextTab = resolveActiveTabAfterNavVisibilityChange(activeTab, prev, hiddenTabs);
    if (nextTab !== activeTab) {
      setActiveTab(nextTab);
    }
  }, [activeTab, hiddenTabs]);



  // Services, settings, drag & drop and window events (useAppBootstrap)
  const { isDraggingOver, setIsDraggingOver, isDraggingWallpaper, bootState } = useAppBootstrap({
    refreshDevices,
    loadLibrary,
    loadThemes,
    refreshQueue,
    setAppVersion,
    setLanguage,
    setCloseToTray,
    setListeningHistoryEnabled: setListeningHistoryEnabledState,
    setDesktopNotificationsEnabled: setDesktopNotificationsEnabledState,
    setAutoFetchCoversBg,
    setCrossfadeDuration,
    setBassBoost,
    setStereoWidenerActive,
    setStereoWidenerAmount,
    setLimiterEnabled,
    handleDropPaths,
    isWallpaperDropActive: isSettingsOpen && settingsTab === 'appearance',
    onDropWallpaperPath: applyWallpaperFromPath,
    stereoWidenerActive,
    stereoWidenerAmount,
    albumPlaybackMode,
  });

  // Playback session preference (useSessionManager)
  const sessionManager = useSessionManager({
    showMessage,
    loc,
  });






  // MusicBrainz release search and cover downloads (useMusicBrainzManager)
  const musicBrainzManager = useMusicBrainzManager({
    setAlbums,
    loadLibrary,
    showMessage,
    loc,
    status,
    albums,
    currentAlbum,
    currentPlayingTrack,
    setTrackDirectCover,
  });
  const { handleUploadCustomCoverDirect } = musicBrainzManager;

  // Smart Auto-DJ / Infinity Queue (useInfinityQueue)
  const {
    infinityQueue,
    handleToggleInfinityQueue,
  } = useInfinityQueue({
    status,
    queue,
    currentPlayingTrack,
    tracks,
    albums,
    refreshQueue,
    showMessage,
    loc,
  });







  // Sleep Timer
  const {
    sleepTimerRemainingSec,
    sleepTimerTargetMode,
    sleepTimerFadeOut,
    isSleepTimerOpen,
    setIsSleepTimerOpen,
    handleSetSleepTimer,
    handleCancelSleepTimer,
  } = useSleepTimer({
    statusRef,
    filePath,
    showMessage,
    loc,
  });



  const { handleExportProfileBackup, handleImportProfileBackup } = useProfileBackup({
    importTitle: loc.settings.importBackupBtn,
    errorPrefix: t.common.errorPrefix,
    refreshPlaylists,
    loadLibrary,
    showMessage,
  });

  const { handleLoadAndPlay } = libraryActions;
  const playDownloadedPath = useCallback((path: string) => void handleLoadAndPlay(path), [handleLoadAndPlay]);
  const { addUrisToQueue, addTrackNextToQueue } = playbackQueue;
  const queueDownloadedPath = useCallback((path: string) => addUrisToQueue([path]), [addUrisToQueue]);
  const downloadsManager = useDownloadsManager({
    visible: activeTab === 'downloads',
    onLibraryUpdated: loadLibrary,
    onPlayTrack: handlePlayLibraryTrack,
    onPlayPath: playDownloadedPath,
    onAddToQueue: handleAddTrackToQueue,
    onAddTrackNext: addTrackNextToQueue,
    onAddUriToQueue: queueDownloadedPath,
  });

  const handleTrackKeyBpmUpdated = useCallback((trackId: number, bpm: number, keyName: string) => {
    setTracks((prev) =>
      prev.map((t) => (t.id === trackId ? { ...t, bpm, initial_key: keyName } : t))
    );
  }, [setTracks]);

  // ============================================
  // TRANSCODING & AUDIO EXPORT
  // ============================================
  const transcodeManager = useTranscodeManager({
    filePath,
    setFilePath,
    currentPlayingTrack,
    status,
    loopPointA,
    loopPointB,
    currentTrackBookmarks,
    activeTrackId,
    reverbEnabled,
    reverbLevel,
    language,
    loc,
    t: loc,
    showMessage,
    isExportOpen,
    setIsExportOpen,
    refreshTrackBookmarks,
    handleAddTrackToQueue,
    loadLibrary,
    setTracks,
    setAlbums,
  });
  const {
    transcodeOutput,
    isTranscoding,
    transcodeProgress,
    transcodeElapsedSeconds,
    handleExportLoopFromModal,
    handleSaveLoopAsBookmarks,
  } = transcodeManager;

  useHotkeysManager({
    statusRef,
    handlePlayPause,
    handleNext,
    handlePrevious,
    handleSeek,
    handleVolumeChange,
    handleToggleMute,
    volumeCurve,
    handleToggleShuffle,
    handleCycleLoopMode,
    handlePitchChange,
    handleTempoChange,
    handleResetDsp,
    toggleMiniPlayer,
    setIsBigScreen,
    setIsSettingsOpen,
    setIsQueueOpen,
    setIsQuickLoadOpen,
    setShowPlaylistModal,
    setIsScanFolderOpen,
    setIsShortcutsModalOpen,
    setIsCommandPaletteOpen,
    handleToggleLyrics,
    handleShowQueue,
    handleNextVisualizer: showNextVisualizer,
    setLoopPointA,
    setLoopPointB,
    setActiveTab,
    handleIncreaseScale,
    handleDecreaseScale,
    handleResetScale,
    formatTime,
    formatVolumeValue,
    showMessage,
    t: loc,
    librarySearchInputRef,
  });



  const mainRouterProps = useMainRouterProps({
    activeTab,
    audioSettings,
    layoutMaxWidth,
    language,
    loc,
    status,
    activeTrackId,
    currentPlayingTrack,
    tracks,
    albums,
    currentAlbum,
    currentCover,
    isCoverLoading,
    cleanLiveTitle,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    filePath,
    setFilePath,
    volumeUnit,
    formatVolumeValue,
    handleToggleVolumeUnit,
    seekFadeEnabled,
    handleToggleSeekFade,
    infinityQueue,
    handleToggleInfinityQueue,
    setActiveTab,
    playerTab,
    setPlayerTab,
    revealPlayerPanel,
    onPlayerPanelRevealed,
    onTransportVisibilityChange: setIsTransportVisible,
    setIsBigScreen,
    toggleMiniPlayer,
    themeBgImage,
    themeOverlay,
    themeBlur,
    handleThemeOverlayChange,
    handleThemeBlurChange,
    handlePickWallpaperFromDisk,
    handleRemoveBgImage,
    showDesktopLyrics,
    onToggleDesktopLyrics: toggleDesktopLyrics,
    ambienceMode,
    onSelectAmbience: selectAmbienceMode,
    setIsSleepTimerOpen,
    sleepTimerRemainingSec,
    sleepTimerTargetMode,
    sleepTimerFadeOut,
    handleSetSleepTimer,
    handleCancelSleepTimer,
    nowPlayingVisualMode,
    handleSelectNowPlayingVisualMode,
    vinylRpm,
    handleSelectVinylRpm,
    tapeSpeed,
    handleSelectTapeSpeed,
    tapeType,
    handleSelectTapeType,
    dspBadgeTitle,
    dspCombination,
    trackWaveformPeaks,
    trackWaveformBands,
    isWaveformLoading,
    handleOpenCoverPicker,
    handleUploadCustomCoverDirect,
    handlePickFiles,
    handleTriggerBackgroundCoverFetch,
    coverSyncProgress,
    formatTime,
    formatTimeMs,
    showMessage,
    uiScale,
    activeTrackKeyBpm,
    practiceSession: practice.session,
    eqAutoStartup,
    handleToggleEqAutoStartup,
    handleApplySignatureProfile,
    // Bundles:
    library: libraryManager,
    libraryActions,
    modals: modalManager,
    playback: playbackController,
    dsp: dspManager,
    queueManager: playbackQueue,
    playlistsManager: playlistManager,
    musicbrainz: musicBrainzManager,
    mastering: masteringEffects,
    searchManager,
    downloadsManager,
  });

  // Built only while the dialog is open, so a closed dialog does not invalidate the modals' props.
  const exportFormProps = isExportOpen
    ? buildExportFormProps({
        language,
        loc,
        transcode: transcodeManager,
        currentPlayingTrack,
        status,
        filePath,
        setFilePath,
        reverbEnabled,
        reverbLevel,
        loopPointA,
        loopPointB,
        currentTrackBookmarks,
        onPlayLibraryTrack: handlePlayLibraryTrack,
        onAddTrackToQueue: handleAddTrackToQueue,
        onAddToPlaylist: openAddToPlaylist,
        onOpenContainingFolder: handleOpenContainingFolder,
        onShowMessage: showMessage,
        onClose: () => setIsExportOpen(false),
      })
    : null;

  const handleResetBitPerfect = useBitPerfectReset({
    status,
    setStatus,
    showMessage,
    loc,
    dsp: dspManager,
    effects: masteringEffects,
    audio: audioSettings,
  });

  const appModalsProps = useAppModalsProps({
    handleResetBitPerfect,
    modals: modalManager,
    exportFormProps,
    library: libraryManager,
    libraryActions,
    playback: playbackController,
    dsp: dspManager,
    queueManager: playbackQueue,
    playlistsManager: playlistManager,
    preferences,
    handleTrackKeyBpmUpdated,
    language,
    loc,
    status,
    currentPlayingTrack,
    currentAlbum,
    currentCover,
    isCoverLoading,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    filePath,
    activeTrackId,
    loopPointA,
    loopPointB,
    setLoopPointA,
    setLoopPointB,
    practice,
    crossfadeDuration,
    setTrackDirectCover,
    showDesktopLyrics,
    setShowDesktopLyrics,
    isSleepTimerOpen,
    setIsSleepTimerOpen,
    sleepTimerRemainingSec,
    sleepTimerTargetMode,
    sleepTimerFadeOut,
    handleSetSleepTimer,
    handleCancelSleepTimer,
    handleCrossfadeDurationChange,
    handleExportLoopFromModal,
    handleSaveLoopAsBookmarks,
    setLanguage: changeLanguage,
    setAmbienceMode,
    setIsBigScreen,
    setActiveTab,
    showMessage,
  });

  const closeSettings = useCallback(() => {
    setIsSettingsOpen(false);
  }, [setIsSettingsOpen]);

  const closeQueue = useCallback(() => {
    setIsQueueOpen(false);
  }, [setIsQueueOpen]);

  const openSaveQueue = useCallback(() => {
    setIsSaveQueueModalOpen(true);
  }, [setIsSaveQueueModalOpen]);

  const closeBigScreen = useCallback(() => {
    setIsBigScreen(false);
  }, []);

  const dismissDragOverlay = useCallback(() => {
    setIsDraggingOver(false);
  }, [setIsDraggingOver]);

  const openExport = useCallback(() => {
    setIsExportOpen(true);
  }, [setIsExportOpen]);

  const handleOpenCreateStemFromCurrent = useCallback(() => {
    setCreateStemProjectTrack(currentPlayingTrack || null);
    setIsCreateStemProjectOpen(true);
  }, [setCreateStemProjectTrack, setIsCreateStemProjectOpen, currentPlayingTrack]);

  const appHeaderProps = useAppHeaderProps({
    updateAvailable: updateManager.hasUpdate,
    updateTitle: updateManager.installed
      ? loc.updates.badgeInstalledTitle
      : fmt(loc.updates.badgeTitle, updateManager.info?.latest_version ?? ''),
    themeManager,
    modalManager,
    // Tabs that redirect to Settings are replaced with `player` right away (effect above).
    activeTab: isMainTab(activeTab) ? activeTab : 'player',
    setActiveTab,
    tracks,
    librarySummary: libraryManager.librarySummary,
    playlists,
    language,
    loc,
  });

  const nowPlayingNavigation = useNowPlayingNavigation({ ...libraryManager, activeTab, setActiveTab, mainContentRef });

  const bottomDockProps = useBottomPlaybackDockProps({
    activeTab,
    isPlayerScrolledDown,
    status,
    currentPlayingTrack,
    filePath,
    language,
    loc,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    currentCover,
    isCoverLoading,
    queue,
    formatTime,
    formatVolumeValue,
    onOpenPlayer: openPlayer,
    setIsBigScreen,
    playbackController,
    toggleMiniPlayer,
    layout: playerBarLayout,
    currentAlbum,
    showLyrics: playerTab === 'lyrics',
    isQueueOpen,
    onOpenLyrics: openLyrics,
    onToggleQueue: handleShowQueue,
    onToggleFavorite: libraryActions.handleToggleFavorite,
    onOpenAlbum: nowPlayingNavigation.openAlbum,
    onOpenArtist: nowPlayingNavigation.openArtist,
  });

  // Floating mini-player view (PiP)
  if (isMiniPlayer) {
    return (
      <MiniPlayerWidget
        title={effectiveDisplayTitle}
        artist={effectiveDisplayArtist}
        coverUrl={currentCover}
        isCoverLoading={isCoverLoading}
        isPlaying={status.state === 'Playing'}
        positionMs={currentPositionMs(status.position_ms)}
        durationMs={status.duration_ms}
        volume={status.volume}
        pitchSemitones={status.pitch_semitones}
        tempoRatio={status.tempo_ratio}
        currentLang={language}
        volumeUnit={volumeUnit}
        onPlayPause={handlePlayPause}
        onPrev={handlePrevious}
        onNext={handleNext}
        onSeek={handleSeek}
        onVolumeChange={handleVolumeChange}
        onToggleMute={handleToggleMute}
        onToggleVolumeUnit={handleToggleVolumeUnit}
        onRestore={toggleMiniPlayer}
      />
    );
  }

  return (
    <div
      className={cn(
        'relative flex size-full max-h-full flex-col overflow-hidden pb-(--app-pb)',
        uiScale >= 1.28
          ? 'px-3 pt-2.5 [--app-pb:0.375rem] sm:px-4'
          : uiScale >= 1.18
            ? 'px-3.5 pt-3 [--app-pb:0.5rem] sm:px-5'
            : 'px-3.5 pt-3 [--app-pb:0.5rem] sm:px-6 sm:pt-3.5 sm:[--app-pb:0.625rem]',
      )}
    >
      <BackgroundLayer
        themeBgImage={themeBgImage}
        themeBlur={themeBlur}
        themeOverlay={themeOverlay}
      />

      {!bootState.isReady && (
        <StartupSplash bootState={bootState} appVersion={appVersion} loc={loc} />
      )}

      {/* On-screen volume OSD with a configurable position */}
      <VolumeOsd volume={status.volume} position={volumeOsdPosition} unit={volumeUnit} />

      {/* Anime ambient effect (Sakura Petals / Neon Rain) */}
      <AnimeAmbienceFX mode={isBigScreen ? 'off' : ambienceMode} opacity={ambienceOpacity} />

      {/* Main UI container (hidden without losing state while the Kiosk full-screen mode is active) */}
      <div
        inert={!bootState.isReady ? true : undefined}
        className={cn('relative z-1 h-full min-h-0 flex-1 flex-col overflow-hidden', isBigScreen ? 'hidden' : 'flex')}
      >
        {/* Top bar / header */}
        <AppHeader {...appHeaderProps} />

        {/* Main content */}
        <MainContentRouter
          mainContentRef={mainContentRef}
          activeTab={activeTab}
          isPlayerScrolledDown={isPlayerScrolledDown}
          isDockVisible={bottomDockProps.isVisible}
          layoutMaxWidth={layoutMaxWidth}
          {...mainRouterProps}
        />

        {/* Floating bottom player dock (mini-player) */}
        <BottomPlaybackDock {...bottomDockProps} />
        <QueueDrawer
          isOpen={isQueueOpen}
          onClose={closeQueue}
          queue={queue}
          status={status}
          tracks={tracks}
          albums={albums}
          infinityQueue={infinityQueue}
          onToggleInfinityQueue={handleToggleInfinityQueue}
          onClearQueue={handleClearQueue}
          onPlayQueueIndex={handlePlayQueueIndex}
          onMoveQueueItem={handleMoveQueueItem}
          onRemoveFromQueue={handleRemoveFromQueue}
          onSaveQueue={openSaveQueue}
          formatTime={formatTime}
          loc={loc}
        />

      </div>

      {/* Immersive Kiosk / full-screen Now Playing mode (F11) */}
      {isBigScreen && (
        <Suspense fallback={null}>
          <BigScreenHost
            options={{
              status,
              filePath,
              currentPlayingTrack,
              currentAlbum,
              tracks,
              albums,
              currentCover,
              isCoverLoading,
              effectiveDisplayTitle,
              effectiveDisplayArtist,
              cleanLiveTitle,
              trackWaveformPeaks,
              trackWaveformBands,
              isWaveformLoading,
              trackBpm: activeTrackKeyBpm.bpm,
              dspCombination,
              dspBadgeTitle,
              dspManager,
              playbackController,
              playbackQueue,
              libraryActions,
              modalManager,
              queueOrigins: playlistManager.queueOrigins,
              infinityQueue,
              language,
              volumeUnit,
              formatVolumeValue,
              onToggleVolumeUnit: handleToggleVolumeUnit,
              visualMode: nowPlayingVisualMode,
              onVisualModeChange: handleSelectNowPlayingVisualMode,
              vinylRpm,
              onVinylRpmChange: handleSelectVinylRpm,
              tapeType,
              onTapeTypeChange: handleSelectTapeType,
              tapeSpeed,
              onTapeSpeedChange: handleSelectTapeSpeed,
              ambienceMode,
              ambienceOpacity,
              onOpenCoverPicker: handleOpenCoverPicker,
              onUploadCustomCoverDirect: handleUploadCustomCoverDirect,
              onCreateStemProject: handleOpenCreateStemFromCurrent,
              onClose: closeBigScreen,
            }}
          />
        </Suspense>
      )}

      {isSettingsOpen && (
        <Suspense fallback={null}>
          <AppSettingsModal
            onClose={closeSettings}
            activeTab={settingsTab}
            onSelectTab={setSettingsTab}
            loc={loc}
            updateAvailable={updateManager.hasUpdate}
            params={{
              language,
              loc,
              appVersion,
              updateManager,
              showMessage,
              audioSettings,
              themeManager,
              modalManager,
              sessionManager,
              scrobblerManager,
              libraryManager,
              dspManager,
              playbackController,
              masteringEffects,
              preferences,
              soundProfiles,
              audioDevices: {
                volumeUnit,
                handleSetVolumeUnit,
                volumeCurve,
                handleSetVolumeCurve,
              },
              themes: {
                setLanguage: changeLanguage,
                customBgPath,
                setCustomBgPath,
                themeBgImage,
                isExternalWallpaperDrag: isDraggingWallpaper,
                handlePickWallpaperFromDisk,
                handleWallpaperDrop,
                handleUploadBgImage,
                handleRemoveBgImage,
                handleThemeOverlayChange,
                handleThemeBlurChange,
                handleSelectIconStyle,
                handleExportTheme,
                handleImportTheme,
              },
              backup: {
                handleExportProfileBackup,
                handleImportProfileBackup,
                handleTriggerBackgroundCoverFetch,
                coverSyncProgress,
                discordRpcEnabled,
                discordRpcConnected,
                discordClientId,
                handleToggleDiscordRpc,
                handleSaveDiscordClientId,
                crossfadeDuration,
                handleCrossfadeDurationChange,
              },
            }}
          />
        </Suspense>
      )}

      <AppModalsContainer {...appModalsProps} />
      {/* Notifications float above dialogs and the big-screen view, so they sit outside both. */}
      <Toaster
        toasts={toasts}
        onDismiss={dismissToast}
        closeLabel={loc.common.close}
        aboveDock={!isBigScreen && bottomDockProps.isVisible}
      >
        <BackgroundScanBadge
          libraryRefresh={libraryManager.libraryRefresh}
          onCancel={() => void libraryManager.cancelLibraryJob()}
          loc={loc}
        />
        <BackgroundExportBadge
          isTranscoding={isTranscoding}
          transcodeProgress={transcodeProgress}
          transcodeElapsedSeconds={transcodeElapsedSeconds}
          transcodeOutput={transcodeOutput}
          onOpenExport={openExport}
          loc={loc}
        />
      </Toaster>
      {/* Outside the main container: its `z-1` stacking context would trap the overlay's `z-124`. */}
      <DragDropOverlay
        isDraggingOver={isDraggingOver}
        onDismiss={dismissDragOverlay}
        loc={loc}
      />
    </div>
  );
}
