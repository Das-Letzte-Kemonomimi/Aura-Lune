import type { ReactNode } from 'react';
import { useAppBootstrap } from '../hooks/useAppBootstrap';
import { useHotkeysManager } from '../hooks/useHotkeysManager';
import { useLibraryManager } from '../hooks/useLibraryManager';
import { useMaintenanceNotice } from '../hooks/useMaintenanceNotice';
import { useModalManager } from '../hooks/useModalManager';
import { usePlaybackErrorToasts } from '../hooks/usePlaybackErrorToasts';
import { usePlaylistManager } from '../hooks/usePlaylistManager';
import { useToasts } from '../hooks/useToasts';
import { useToolMissingToasts } from '../hooks/useToolMissingToasts';
import { useVisualizerMode } from '../hooks/useVisualizerMode';
import { formatTime } from '../utils/timeFormat';
import {
  DspProvider,
  LibraryProvider,
  ModalStateProvider,
  PlaybackProvider,
  PreferencesProvider,
  ShellProvider,
} from './appContexts';
import { useDspDomain } from './domains/useDspDomain';
import { useLibraryDomain } from './domains/useLibraryDomain';
import { usePlaybackDomain } from './domains/usePlaybackDomain';
import { usePlayerState } from './domains/usePlayerState';
import { usePreferencesDomain } from './domains/usePreferencesDomain';
import { useShellDomain } from './domains/useShellDomain';

/**
 * Runs the domain hooks and shares each domain through its context. This component renders on
 * every change; what is below it only when a context it reads has changed.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const modals = useModalManager();
  const { showMessage, dismiss: dismissToast } = useToasts();
  const player = usePlayerState();
  const preferences = usePreferencesDomain({
    showMessage,
    isDiscordStatusShown: modals.isSettingsOpen && modals.settingsTab === 'integrations',
  });
  const { loc } = preferences;
  const shell = useShellDomain({ modals, showMessage, loc });
  usePlaybackErrorToasts(showMessage);
  useToolMissingToasts(showMessage, loc);

  const libraryManager = useLibraryManager({
    mainContentRef: shell.mainContentRef,
    status: player.status,
    setStatus: player.setStatus,
    setFilePath: player.setFilePath,
    setActiveTrackId: player.setActiveTrackId,
    showMessage,
    loc,
    isLibraryActive: shell.activeTab === 'library',
  });
  const playlists = usePlaylistManager({
    language: preferences.language,
    loc,
    t: loc,
    showMessage,
    setTrackDirectCover: player.setTrackDirectCover,
    setActiveTrackId: player.setActiveTrackId,
    closeAddToPlaylist: modals.closeAddToPlaylist,
    libraryVersion: libraryManager.libraryVersion,
  });
  const dsp = useDspDomain({ player, preferences, library: libraryManager });
  const playback = usePlaybackDomain({ player, preferences, modals, library: libraryManager, playlists, dsp });
  const library = useLibraryDomain({
    activeTab: shell.activeTab,
    preferences,
    modals,
    library: libraryManager,
    playlists,
    dsp,
    playback,
  });

  const startup = useAppBootstrap({
    refreshDevices: dsp.refreshDevices,
    loadLibrary: library.loadLibrary,
    loadThemes: preferences.loadThemes,
    refreshQueue: playback.refreshQueue,
    setAppVersion: preferences.setAppVersion,
    setLanguage: preferences.setLanguage,
    setCloseToTray: preferences.setCloseToTray,
    setListeningHistoryEnabled: preferences.setListeningHistoryEnabledState,
    setDesktopNotificationsEnabled: preferences.setDesktopNotificationsEnabledState,
    setAutoFetchCoversBg: preferences.setAutoFetchCoversBg,
    setCrossfadeDuration: dsp.setCrossfadeDuration,
    setBassBoost: dsp.setBassBoost,
    setStereoWidenerActive: dsp.setStereoWidenerActive,
    setStereoWidenerAmount: dsp.setStereoWidenerAmount,
    setLimiterEnabled: dsp.setLimiterEnabled,
    handleDropPaths: library.handleDropPaths,
    isWallpaperDropActive: modals.isSettingsOpen && modals.settingsTab === 'appearance',
    onDropWallpaperPath: preferences.applyWallpaperFromPath,
    stereoWidenerActive: dsp.stereoWidenerActive,
    stereoWidenerAmount: dsp.stereoWidenerAmount,
    albumPlaybackMode: preferences.albumPlaybackMode,
  });

  useMaintenanceNotice(showMessage, loc, startup.bootState.isReady);

  const { showNext: showNextVisualizer } = useVisualizerMode();
  useHotkeysManager({
    enabled: !modals.isOnboardingOpen,
    statusRef: playback.statusRef,
    handlePlayPause: playback.handlePlayPause,
    handleNext: playback.handleNext,
    handlePrevious: playback.handlePrevious,
    handleSeek: playback.handleSeek,
    handleVolumeChange: playback.handleVolumeChange,
    handleToggleMute: playback.handleToggleMute,
    volumeCurve: preferences.volumeCurve,
    handleToggleShuffle: playback.handleToggleShuffle,
    handleCycleLoopMode: playback.handleCycleLoopMode,
    handlePitchChange: dsp.handlePitchChange,
    handleTempoChange: dsp.handleTempoChange,
    handleResetDsp: dsp.handleResetDsp,
    toggleMiniPlayer: shell.toggleMiniPlayer,
    setIsBigScreen: shell.setIsBigScreen,
    setIsSettingsOpen: modals.setIsSettingsOpen,
    setIsQueueOpen: modals.setIsQueueOpen,
    setIsQuickLoadOpen: modals.setIsQuickLoadOpen,
    setShowPlaylistModal: modals.setShowPlaylistModal,
    setIsScanFolderOpen: library.setIsScanFolderOpen,
    setIsShortcutsModalOpen: modals.setIsShortcutsModalOpen,
    setIsCommandPaletteOpen: modals.setIsCommandPaletteOpen,
    handleToggleLyrics: shell.handleToggleLyrics,
    handleShowQueue: shell.handleShowQueue,
    handleNextVisualizer: showNextVisualizer,
    setLoopPointA: playback.setLoopPointA,
    setLoopPointB: playback.setLoopPointB,
    setActiveTab: shell.setActiveTab,
    handleIncreaseScale: preferences.handleIncreaseScale,
    handleDecreaseScale: preferences.handleDecreaseScale,
    handleResetScale: preferences.handleResetScale,
    formatTime,
    formatVolumeValue: preferences.formatVolumeValue,
    showMessage,
    t: loc,
    librarySearchInputRef: library.librarySearchInputRef,
  });

  return (
    <PreferencesProvider value={preferences}>
      <ShellProvider value={{ ...shell, ...startup, dismissToast }}>
        <ModalStateProvider value={modals}>
          <DspProvider value={dsp}>
            <PlaybackProvider value={playback}>
              <LibraryProvider value={library}>{children}</LibraryProvider>
            </PlaybackProvider>
          </DspProvider>
        </ModalStateProvider>
      </ShellProvider>
    </PreferencesProvider>
  );
}
