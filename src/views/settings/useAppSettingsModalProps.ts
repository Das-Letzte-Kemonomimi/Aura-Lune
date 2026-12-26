import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
  useShellState,
} from '../../contexts/appContexts';
import type { GeneralSettingsViewProps } from './GeneralSettingsView';
import type { PlayerSettingsViewProps } from './PlayerSettingsView';
import type { PlaybackSettingsViewProps } from './PlaybackSettingsView';
import type { OutputSettingsViewProps } from './OutputSettingsView';
import type { EngineSettingsViewProps } from './EngineSettingsView';
import type { LibrarySettingsViewProps } from './LibrarySettingsView';
import type { IntegrationsSettingsViewProps } from './IntegrationsSettingsView';
import type { ProvidersSettingsViewProps } from './ProvidersSettingsView';
import type { ToolsSettingsViewProps } from './ToolsSettingsView';
import type { AppearanceSettingsViewProps } from './AppearanceSettingsView';
import type { UpdatesSettingsViewProps } from './UpdatesSettingsView';
import type { AboutSettingsViewProps } from './AboutSettingsView';
import type { DataSettingsViewProps } from './DataSettingsView';

/** The props of every settings page, read from the app contexts. */
export function useAppSettingsModalProps() {
  const prefs = usePreferencesState();
  const prefsActions = usePreferencesActions();
  const shell = useShellState();
  const { setIsBigScreen } = useShellActions();
  const modalActions = useModalActions();
  const dsp = useDspState();
  const dspActions = useDspActions();
  const library = useLibraryState();
  const libraryActions = useLibraryActions();
  const { language, loc, updateManager } = prefs;
  const { showMessage } = prefsActions;

  const generalProps: GeneralSettingsViewProps = {
    loc,
    language,
    onLanguageChange: prefsActions.changeLanguage,
    restoreSessionOnStartup: prefs.restoreSessionOnStartup,
    onToggleRestoreSessionOnStartup: prefsActions.handleToggleRestoreSessionOnStartup,
    closeToTray: prefs.closeToTray,
    onToggleCloseToTray: prefsActions.handleToggleCloseToTray,
    desktopNotificationsEnabled: prefs.desktopNotificationsEnabled,
    onToggleDesktopNotifications: () => {
      prefsActions.setDesktopNotificationsEnabled(!prefs.desktopNotificationsEnabled);
    },
    albumPlaybackMode: prefs.albumPlaybackMode,
    onSetAlbumPlaybackMode: (mode) => {
      prefsActions.setAlbumPlaybackMode(mode);
    },
    listeningHistoryEnabled: prefs.listeningHistoryEnabled,
    onToggleListeningHistory: () => {
      prefsActions.setListeningHistoryEnabled(!prefs.listeningHistoryEnabled);
    },
    onOpenOnboarding: () => {
      // Setup shows the wallpaper through, so nothing may stay open behind it.
      modalActions.setIsSettingsOpen(false);
      setIsBigScreen(false);
      modalActions.setIsOnboardingOpen(true);
    },
  };

  const appearanceProps: AppearanceSettingsViewProps = {
    loc,
    buttonGlowEnabled: prefs.buttonGlowEnabled,
    onToggleGlow: () => prefsActions.setButtonGlowEnabled((prev) => !prev),
    uiScale: prefs.uiScale,
    onResetScale: prefsActions.handleResetScale,
    onSelectScale: prefsActions.handleSelectScale,
    themes: prefs.themes,
    currentTheme: prefs.currentTheme,
    onSelectTheme: prefsActions.handleSelectTheme,
    onImportTheme: prefsActions.handleImportTheme,
    onExportTheme: prefsActions.handleExportTheme,
    onDeleteTheme: prefsActions.handleDeleteTheme,
    onRestoreTheme: prefsActions.handleRestoreTheme,
    customBgPath: prefs.customBgPath,
    onCustomBgPathChange: prefsActions.setCustomBgPath,
    themeBgImage: prefs.themeBgImage,
    isExternalWallpaperDrag: shell.isDraggingWallpaper,
    onPickWallpaperFromDisk: prefsActions.handlePickWallpaperFromDisk,
    onWallpaperDrop: prefsActions.handleWallpaperDrop,
    onUploadBgImage: prefsActions.handleUploadBgImage,
    onRemoveBgImage: prefsActions.handleRemoveBgImage,
    themeOverlay: prefs.themeOverlay,
    onThemeOverlayChange: prefsActions.handleThemeOverlayChange,
    themeBlur: prefs.themeBlur,
    onThemeBlurChange: prefsActions.handleThemeBlurChange,
    appIconStyle: prefs.appIconStyle,
    onSelectIconStyle: prefsActions.handleSelectIconStyle,
    volumeOsdPosition: prefs.volumeOsdPosition,
    onSetVolumeOsdPosition: prefsActions.setVolumeOsdPosition,
  };

  const playerProps: PlayerSettingsViewProps = {
    loc,
    visualMode: prefs.nowPlayingVisualMode,
    onSelectVisualMode: prefsActions.handleSelectNowPlayingVisualMode,
    vinylRpm: prefs.vinylRpm,
    onSelectVinylRpm: prefsActions.handleSelectVinylRpm,
    tapeSpeed: prefs.tapeSpeed,
    onSelectTapeSpeed: prefsActions.handleSelectTapeSpeed,
    tapeType: prefs.tapeType,
    onSelectTapeType: prefsActions.handleSelectTapeType,
    ambienceMode: prefs.ambienceMode,
    onSelectAmbienceMode: prefsActions.selectAmbienceMode,
    onOpenAppearance: () => modalActions.setSettingsTab('appearance'),
  };

  const playbackProps: PlaybackSettingsViewProps = {
    loc,
    crossfadeDuration: dsp.crossfadeDuration,
    onCrossfadeDurationChange: dspActions.handleCrossfadeDurationChange,
    autoplayEnabled: dsp.autoplayEnabled,
    onToggleAutoplay: dspActions.handleToggleAutoplay,
    seekFadeEnabled: dsp.seekFadeEnabled,
    onToggleSeekFade: dspActions.handleToggleSeekFade,
    silenceTrimmingEnabled: dsp.silenceTrimmingEnabled,
    silenceTrimmingThreshold: dsp.silenceTrimmingThreshold,
    onSetSilenceTrimming: dspActions.handleSetSilenceTrimming,
    instantVolume: prefs.instantVolume,
    onToggleInstantVolume: () => {
      prefsActions.setInstantVolume(!prefs.instantVolume);
    },
    volumeUnit: prefs.volumeUnit,
    onSetVolumeUnit: prefsActions.handleSetVolumeUnit,
    volumeCurve: prefs.volumeCurve,
    onSetVolumeCurve: prefsActions.handleSetVolumeCurve,
    replaygainMode: dsp.replaygainMode,
    replaygainPreAmp: dsp.replaygainPreAmp,
    replaygainFallbackGain: dsp.replaygainFallbackGain,
    replaygainPreventClipping: dsp.replaygainPreventClipping,
    onSetReplayGain: dspActions.handleSetReplayGain,
    replaygainStatus: dsp.replaygainStatus,
    replaygainScanWriteTags: dsp.replaygainScanWriteTags,
    onToggleReplaygainScanWriteTags: () => dspActions.setReplaygainScanWriteTags((prev) => !prev),
    onScanLibraryReplayGain: dspActions.handleScanLibraryReplayGain,
    isReplaygainScanning: dsp.isReplaygainScanning,
  };

  const audioProps: OutputSettingsViewProps = {
    loc,
    onOpenHealthCheck: () => modalActions.setIsHealthCheckModalOpen(true),
    onRefreshDevices: dspActions.refreshDevices,
    outputs: dsp.outputs,
    onRefreshOutputs: dspActions.refreshOutputs,
    onSelectOutput: dspActions.handleSelectOutput,
    soundProfiles: dsp.soundProfiles,
    onRefreshSoundProfiles: dspActions.refreshSoundProfiles,
    onRememberSoundProfile: dspActions.rememberSoundProfile,
    onForgetSoundProfile: dspActions.forgetSoundProfile,
    cards: dsp.cards,
    onDisableProAudio: dspActions.handleDisableProAudio,
    onEnableProAudio: dspActions.handleEnableProAudio,
    onSetCardProfile: dspActions.handleSetCardProfile,
    onSetBluetoothCodec: dspActions.handleSetBluetoothCodec,
  };

  const engineProps: EngineSettingsViewProps = {
    loc,
    eqAutoStartup: dsp.eqAutoStartup,
    onToggleEqAutoStartup: () => void dspActions.handleToggleEqAutoStartup(),
    dspAutoStartup: dsp.dspAutoStartup,
    onToggleDspAutoStartup: dspActions.handleToggleDspAutoStartup,
    dspDefaultEngine: dsp.dspDefaultEngine,
    onSetDefaultDspEngine: dspActions.handleSetDefaultDspEngine,
    audioBufferMs: dsp.audioBufferMs,
    onSetAudioBuffer: dspActions.handleSetAudioBuffer,
    dspBlockSize: dsp.dspBlockSize,
    onSetDspBlockSize: dspActions.handleSetDspBlockSize,
    crossfeedEnabled: dsp.crossfeedEnabled,
    crossfeedPreset: dsp.crossfeedPreset,
    crossfeedFcut: dsp.crossfeedFcut,
    crossfeedFeed: dsp.crossfeedFeed,
    onSetCrossfeed: dspActions.handleSetCrossfeed,
  };

  const libraryProps: LibrarySettingsViewProps = {
    loc,
    downloads: library.downloadsManager,
    libraryFolders: library.libraryFolders,
    libraryFoldersBusy: library.libraryFoldersBusy,
    libraryFoldersError: library.libraryFoldersError,
    libraryFolderCoveredBy: library.libraryFolderCoveredBy,
    onReloadLibraryFolders: libraryActions.reloadLibraryFolders,
    onAddLibraryFolder: libraryActions.handleAddLibraryFolder,
    onRemoveLibraryFolder: libraryActions.handleRemoveLibraryFolder,
    onCheckLibraryFolders: libraryActions.handleCheckLibraryFolders,
    onFullScan: libraryActions.startLibraryRefresh,
    checkLibraryOnStartup: library.checkLibraryOnStartup,
    onToggleCheckLibraryOnStartup: libraryActions.handleToggleCheckLibraryOnStartup,
    watchLibraryFolders: library.watchLibraryFolders,
    onToggleWatchLibraryFolders: libraryActions.handleToggleWatchLibraryFolders,
    libraryRefresh: library.libraryRefresh,
    libraryRefreshSummary: library.libraryRefreshSummary,
    dismissLibraryRefreshSummary: libraryActions.dismissLibraryRefreshSummary,
    autoFetchCoversBg: prefs.autoFetchCoversBg,
    onToggleAutoFetchCoversBg: prefsActions.handleToggleAutoFetchCoversBg,
    onTriggerBackgroundCoverFetch: libraryActions.handleTriggerBackgroundCoverFetch,
    coverSyncProgress: library.coverSyncProgress,
  };

  const integrationsProps: IntegrationsSettingsViewProps = {
    loc,
    discordRpcEnabled: prefs.discordRpcEnabled,
    discordRpcConnected: prefs.discordRpcConnected,
    discordClientId: prefs.discordClientId,
    onToggleDiscordRpc: prefsActions.handleToggleDiscordRpc,
    onSaveDiscordClientId: prefsActions.handleSaveDiscordClientId,
    listenbrainzEnabled: prefs.listenbrainzEnabled,
    listenbrainzToken: prefs.listenbrainzToken,
    listenbrainzUser: prefs.listenbrainzUser,
    listenbrainzStatusMsg: prefs.listenbrainzStatusMsg,
    listenbrainzTesting: prefs.listenbrainzTesting,
    onToggleListenbrainz: prefsActions.handleToggleListenbrainz,
    onListenbrainzTokenChange: prefsActions.handleListenbrainzTokenChange,
    onTestListenbrainz: prefsActions.handleTestListenbrainz,
    lastfmEnabled: prefs.lastfmEnabled,
    lastfmUsername: prefs.lastfmUsername,
    lastfmSessionKey: prefs.lastfmSessionKey,
    lastfmPendingToken: prefs.lastfmPendingToken,
    lastfmTesting: prefs.lastfmTesting,
    lastfmStatusMsg: prefs.lastfmStatusMsg,
    lastfmCustomKey: prefs.lastfmCustomKey,
    lastfmCustomSecret: prefs.lastfmCustomSecret,
    onToggleLastfm: prefsActions.handleToggleLastfm,
    onConnectLastfm: prefsActions.handleConnectLastfm,
    onConfirmLastfmAuth: prefsActions.handleConfirmLastfmAuth,
    onDisconnectLastfm: prefsActions.handleDisconnectLastfm,
    onManualLastfmSessionKeyChange: prefsActions.handleManualLastfmSessionKeyChange,
    onValidateLastfmSession: prefsActions.handleValidateLastfmSession,
    onSaveLastfmCustomKeys: prefsActions.handleSaveLastfmCustomKeys,
  };

  const dataProps: DataSettingsViewProps = {
    loc,
    language,
    showMessage,
    onDataChanged: libraryActions.reloadRestoredData,
    libraryRefresh: library.libraryRefresh,
  };

  const providersProps: ProvidersSettingsViewProps = {
    loc,
    showMessage: showMessage,
  };

  const toolsProps: ToolsSettingsViewProps = { language, loc };

  const updatesProps: UpdatesSettingsViewProps = {
    language,
    loc,
    buildInfo: updateManager.buildInfo,
    info: updateManager.info,
    checking: updateManager.checking,
    installing: updateManager.installing,
    installed: updateManager.installed,
    previousVersion: updateManager.previousVersion,
    progress: updateManager.progress,
    error: updateManager.error,
    isSkipped: updateManager.isSkipped,
    autoCheckEnabled: updateManager.autoCheckEnabled,
    onCheckNow: () => void updateManager.checkNow(),
    onInstall: () => void updateManager.install(),
    onFindPrevious: updateManager.findPrevious,
    onInstallPrevious: (version) => void updateManager.installPrevious(version),
    onRestart: () => void updateManager.restart(),
    onSkip: () => void updateManager.skip(),
    onToggleAutoCheck: (enabled) => void updateManager.setAutoCheck(enabled),
  };

  const aboutProps: AboutSettingsViewProps = {
    appIconStyle: prefs.appIconStyle,
    appVersion: prefs.appVersion,
    buildInfo: updateManager.buildInfo,
    language,
    loc,
    onOpenHealthCheck: () => modalActions.setIsHealthCheckModalOpen(true),
    showMessage: showMessage,
  };

  return {
    generalProps,
    appearanceProps,
    playerProps,
    playbackProps,
    audioProps,
    engineProps,
    libraryProps,
    integrationsProps,
    providersProps,
    dataProps,
    toolsProps,
    updatesProps,
    aboutProps,
  };
}
