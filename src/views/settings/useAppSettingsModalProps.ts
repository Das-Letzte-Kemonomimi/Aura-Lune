import type { useAudioSettings } from '../../hooks/useAudioSettings';
import type { useSoundProfiles } from '../../hooks/useSoundProfiles';
import type { useLibraryManager } from '../../hooks/useLibraryManager';
import type { useThemeManager } from '../../hooks/useThemeManager';
import type { useModalManager } from '../../hooks/useModalManager';
import type { useSessionManager } from '../../hooks/useSessionManager';
import type { useScrobblerManager } from '../../hooks/useScrobblerManager';
import type { useDspManager } from '../../hooks/useDspManager';
import type { usePlaybackController } from '../../hooks/usePlaybackController';
import type { UpdateManager } from '../../hooks/useUpdateManager';
import type { useAudioMasteringEffects } from '../../hooks/useAudioMasteringEffects';
import type { useAppPreferences } from '../../hooks/useAppPreferences';
import React from 'react';
import type { Language, Translations } from '../../i18n';
import type { GeneralSettingsViewProps } from './GeneralSettingsView';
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

export interface UseAppSettingsModalPropsParams {
  audioSettings?: ReturnType<typeof useAudioSettings>;
  themeManager?: ReturnType<typeof useThemeManager>;
  modalManager?: ReturnType<typeof useModalManager>;
  sessionManager?: ReturnType<typeof useSessionManager>;
  scrobblerManager?: ReturnType<typeof useScrobblerManager>;
  libraryManager?: ReturnType<typeof useLibraryManager>;
  dspManager?: ReturnType<typeof useDspManager>;
  playbackController?: ReturnType<typeof usePlaybackController>;
  masteringEffects?: ReturnType<typeof useAudioMasteringEffects>;
  preferences?: ReturnType<typeof useAppPreferences>;
  soundProfiles?: ReturnType<typeof useSoundProfiles>;
  updateManager: UpdateManager;
  language: Language;
  loc: Translations;
  appVersion: string;
  showMessage: (msg: string, isError?: boolean) => void;
  audioDevices?: Partial<{
    instantVolume: boolean;
    setInstantVolume: React.Dispatch<React.SetStateAction<boolean>>;
    volumeUnit: import("../../hooks/useVolumeUnit").VolumeUnit;
    handleSetVolumeUnit: (unit: import("../../hooks/useVolumeUnit").VolumeUnit) => void;
    volumeCurve: import("../../utils/volumeCurve").VolumeCurve;
    handleSetVolumeCurve: (curve: import("../../utils/volumeCurve").VolumeCurve) => void;
    volumeOsdPosition: import("../../components/player/VolumeOsd").VolumeOsdPosition;
    setVolumeOsdPosition: React.Dispatch<React.SetStateAction<import("../../components/player/VolumeOsd").VolumeOsdPosition>>;
    listeningHistoryEnabled: boolean;
    setListeningHistoryEnabled: (enabled: boolean) => void;
    desktopNotificationsEnabled: boolean;
    setDesktopNotificationsEnabled: (next: boolean | ((prev: boolean) => boolean)) => void;
    albumPlaybackMode: import("../../types/playback").AlbumPlaybackBehavior;
    setAlbumPlaybackMode: React.Dispatch<React.SetStateAction<import("../../types/playback").AlbumPlaybackBehavior>>;
  }>;
  themes?: Partial<{
    setLanguage: (lang: import("../../i18n").Language) => void;
    buttonGlowEnabled: boolean;
    setButtonGlowEnabled: React.Dispatch<React.SetStateAction<boolean>>;
    customBgPath: string;
    setCustomBgPath: React.Dispatch<React.SetStateAction<string>>;
    themeBgImage: string | null;
    isExternalWallpaperDrag?: boolean;
    handlePickWallpaperFromDisk: () => Promise<void>;
    handleWallpaperDrop: (e: React.DragEvent) => Promise<void>;
    handleUploadBgImage: () => Promise<void>;
    handleRemoveBgImage: () => Promise<void>;
    handleThemeOverlayChange: (value: number) => void;
    handleThemeBlurChange: (value: number) => void;
    handleSelectIconStyle: (style: "lineout" | "classic") => Promise<void>;
    handleExportTheme: () => Promise<void>;
    handleImportTheme: () => Promise<void>;
  }>;
  about?: Partial<{
    appIconStyle: AboutSettingsViewProps['appIconStyle'];
    setIsHealthCheckModalOpen: (v: boolean) => void;
    setIsOnboardingOpen: (v: boolean) => void;
  }>;
  backup?: Partial<{
    handleExportProfileBackup: () => Promise<void>;
    handleImportProfileBackup: () => Promise<void>;
    closeToTray: boolean;
    handleToggleCloseToTray: (enabled: boolean) => Promise<void>;
    handleClearListeningHistory: () => Promise<void>;
    autoFetchCoversBg: boolean;
    handleToggleAutoFetchCoversBg: (enabled: boolean) => Promise<void>;
    handleTriggerBackgroundCoverFetch: () => Promise<void>;
    coverSyncProgress: import('../../types/library').CoverSyncProgress;
    discordRpcEnabled: boolean;
    discordRpcConnected: boolean;
    discordClientId: string;
    handleToggleDiscordRpc: (enabled: boolean) => Promise<void>;
    handleSaveDiscordClientId: (newId: string) => Promise<void>;
    crossfadeDuration: number;
    handleCrossfadeDurationChange: (ms: number) => Promise<unknown>;
  }>;
}

/**
 * Builds the Settings window tab props from the domain hooks and overrides from `App`.
 * Each tab merges several managers; the type assertions describe where the values come from
 * (field types are checked, completeness is not; React contexts will replace this eventually).
 */
export function useAppSettingsModalProps(params: UseAppSettingsModalPropsParams) {
  const { language, loc, updateManager } = params;

  const audioDevices = {
    ...(params.audioSettings || {}),
    // "Restore the session at start-up" belongs to useSessionManager (it was missing here before,
    // so the toggle in the Devices tab did nothing).
    ...(params.sessionManager || {}),
    ...(params.dspManager || {}),
    ...(params.modalManager || {}),
    ...(params.preferences || {}),
    ...(params.soundProfiles || {}),
    ...(params.audioDevices || {}),
  } as ReturnType<typeof useAudioSettings> &
    ReturnType<typeof useSoundProfiles> &
    ReturnType<typeof useSessionManager> &
    ReturnType<typeof useDspManager> &
    ReturnType<typeof useModalManager> &
    ReturnType<typeof useAppPreferences> &
    Required<NonNullable<UseAppSettingsModalPropsParams['audioDevices']>>;
  const themes = {
    ...(params.themeManager || {}),
    ...(params.preferences || {}),
    ...(params.themes || {}),
  } as ReturnType<typeof useThemeManager> &
    ReturnType<typeof useAppPreferences> &
    Required<NonNullable<UseAppSettingsModalPropsParams['themes']>>;
  const about = {
    ...(params.themeManager || {}),
    ...(params.modalManager || {}),
    ...params.about,
  } as ReturnType<typeof useThemeManager> &
    ReturnType<typeof useModalManager> &
    Required<NonNullable<UseAppSettingsModalPropsParams['about']>>;
  const backup = {
    ...(params.sessionManager || {}),
    ...(params.scrobblerManager || {}),
    ...(params.masteringEffects || {}),
    ...(params.preferences || {}),
    ...(params.backup || {}),
  } as ReturnType<typeof useSessionManager> &
    ReturnType<typeof useScrobblerManager> &
    ReturnType<typeof useAudioMasteringEffects> &
    ReturnType<typeof useAppPreferences> &
    Required<NonNullable<UseAppSettingsModalPropsParams['backup']>>;

  const generalProps: GeneralSettingsViewProps = {
    loc,
    language,
    onLanguageChange: themes.setLanguage,
    restoreSessionOnStartup: audioDevices.restoreSessionOnStartup,
    onToggleRestoreSessionOnStartup: audioDevices.handleToggleRestoreSessionOnStartup,
    closeToTray: backup.closeToTray,
    onToggleCloseToTray: backup.handleToggleCloseToTray,
    onClearListeningHistory: backup.handleClearListeningHistory,
    desktopNotificationsEnabled: audioDevices.desktopNotificationsEnabled,
    onToggleDesktopNotifications: () => {
      const nextVal = !audioDevices.desktopNotificationsEnabled;
      audioDevices.setDesktopNotificationsEnabled(nextVal);
    },
    albumPlaybackMode: audioDevices.albumPlaybackMode,
    onSetAlbumPlaybackMode: (mode) => {
      audioDevices.setAlbumPlaybackMode(mode);
    },
    listeningHistoryEnabled: audioDevices.listeningHistoryEnabled,
    onToggleListeningHistory: () => {
      audioDevices.setListeningHistoryEnabled(!audioDevices.listeningHistoryEnabled);
    },
    onOpenOnboarding: () => about.setIsOnboardingOpen(true),
  };

  const appearanceProps: AppearanceSettingsViewProps = {
    loc,
    buttonGlowEnabled: themes.buttonGlowEnabled,
    onToggleGlow: () => themes.setButtonGlowEnabled((prev: boolean) => !prev),
    uiScale: themes.uiScale,
    onResetScale: themes.handleResetScale,
    onSelectScale: themes.handleSelectScale,
    themes: themes.themes,
    currentTheme: themes.currentTheme,
    onSelectTheme: themes.handleSelectTheme,
    customBgPath: themes.customBgPath,
    onCustomBgPathChange: themes.setCustomBgPath,
    themeBgImage: themes.themeBgImage,
    isExternalWallpaperDrag: themes.isExternalWallpaperDrag,
    onPickWallpaperFromDisk: themes.handlePickWallpaperFromDisk,
    onWallpaperDrop: themes.handleWallpaperDrop,
    onUploadBgImage: themes.handleUploadBgImage,
    onRemoveBgImage: themes.handleRemoveBgImage,
    themeOverlay: themes.themeOverlay,
    onThemeOverlayChange: themes.handleThemeOverlayChange,
    themeBlur: themes.themeBlur,
    onThemeBlurChange: themes.handleThemeBlurChange,
    appIconStyle: themes.appIconStyle,
    onSelectIconStyle: themes.handleSelectIconStyle,
    volumeOsdPosition: audioDevices.volumeOsdPosition,
    onSetVolumeOsdPosition: audioDevices.setVolumeOsdPosition,
  };

  const playbackProps: PlaybackSettingsViewProps = {
    loc,
    crossfadeDuration: backup.crossfadeDuration,
    onCrossfadeDurationChange: backup.handleCrossfadeDurationChange,
    autoplayEnabled: audioDevices.autoplayEnabled,
    onToggleAutoplay: audioDevices.handleToggleAutoplay,
    seekFadeEnabled: audioDevices.seekFadeEnabled,
    onToggleSeekFade: audioDevices.handleToggleSeekFade,
    silenceTrimmingEnabled: audioDevices.silenceTrimmingEnabled,
    silenceTrimmingThreshold: audioDevices.silenceTrimmingThreshold,
    onSetSilenceTrimming: audioDevices.handleSetSilenceTrimming,
    instantVolume: audioDevices.instantVolume,
    onToggleInstantVolume: () => {
      audioDevices.setInstantVolume(!audioDevices.instantVolume);
    },
    volumeUnit: audioDevices.volumeUnit,
    onSetVolumeUnit: audioDevices.handleSetVolumeUnit,
    volumeCurve: audioDevices.volumeCurve,
    onSetVolumeCurve: audioDevices.handleSetVolumeCurve,
    replaygainMode: audioDevices.replaygainMode,
    replaygainPreAmp: audioDevices.replaygainPreAmp,
    replaygainFallbackGain: audioDevices.replaygainFallbackGain,
    replaygainPreventClipping: audioDevices.replaygainPreventClipping,
    onSetReplayGain: audioDevices.handleSetReplayGain,
    replaygainStatus: audioDevices.replaygainStatus,
    replaygainScanWriteTags: audioDevices.replaygainScanWriteTags,
    onToggleReplaygainScanWriteTags: () => audioDevices.setReplaygainScanWriteTags((prev: boolean) => !prev),
    onScanLibraryReplayGain: audioDevices.handleScanLibraryReplayGain,
    isReplaygainScanning: audioDevices.isReplaygainScanning,
  };

  const audioProps: OutputSettingsViewProps = {
    loc,
    onOpenHealthCheck: () => audioDevices.setIsHealthCheckModalOpen(true),
    onRefreshDevices: audioDevices.refreshDevices,
    outputs: audioDevices.outputs,
    onRefreshOutputs: audioDevices.refreshOutputs,
    onSelectOutput: audioDevices.handleSelectOutput,
    soundProfiles: audioDevices.soundProfiles,
    onRefreshSoundProfiles: audioDevices.refreshSoundProfiles,
    onRememberSoundProfile: audioDevices.rememberSoundProfile,
    onForgetSoundProfile: audioDevices.forgetSoundProfile,
    cards: audioDevices.cards,
    onDisableProAudio: audioDevices.handleDisableProAudio,
    onEnableProAudio: audioDevices.handleEnableProAudio,
    onSetCardProfile: audioDevices.handleSetCardProfile,
    onSetBluetoothCodec: audioDevices.handleSetBluetoothCodec,
  };

  const engineProps: EngineSettingsViewProps = {
    loc,
    dspAutoStartup: audioDevices.dspAutoStartup,
    onToggleDspAutoStartup: audioDevices.handleToggleDspAutoStartup,
    dspDefaultEngine: audioDevices.dspDefaultEngine,
    onSetDefaultDspEngine: audioDevices.handleSetDefaultDspEngine,
    audioBufferMs: audioDevices.audioBufferMs,
    onSetAudioBuffer: audioDevices.handleSetAudioBuffer,
    dspBlockSize: audioDevices.dspBlockSize,
    onSetDspBlockSize: audioDevices.handleSetDspBlockSize,
    crossfeedEnabled: audioDevices.crossfeedEnabled,
    crossfeedPreset: audioDevices.crossfeedPreset,
    crossfeedFcut: audioDevices.crossfeedFcut,
    crossfeedFeed: audioDevices.crossfeedFeed,
    onSetCrossfeed: audioDevices.handleSetCrossfeed,
  };

  const library = (params.libraryManager || {}) as ReturnType<typeof useLibraryManager>;
  const libraryProps: LibrarySettingsViewProps = {
    loc,
    libraryFolders: library.libraryFolders ?? [],
    libraryFoldersBusy: library.libraryFoldersBusy ?? false,
    libraryFoldersError: library.libraryFoldersError ?? null,
    libraryFolderCoveredBy: library.libraryFolderCoveredBy ?? null,
    onReloadLibraryFolders: library.reloadLibraryFolders,
    onAddLibraryFolder: library.handleAddLibraryFolder,
    onRemoveLibraryFolder: library.handleRemoveLibraryFolder,
    onCheckLibraryFolders: library.handleCheckLibraryFolders,
    onFullScan: library.startLibraryRefresh,
    checkLibraryOnStartup: library.checkLibraryOnStartup ?? true,
    onToggleCheckLibraryOnStartup: library.handleToggleCheckLibraryOnStartup,
    watchLibraryFolders: library.watchLibraryFolders ?? true,
    onToggleWatchLibraryFolders: library.handleToggleWatchLibraryFolders,
    libraryRefresh: library.libraryRefresh ?? { running: false, phase: '', processed: 0, total: 0 },
    libraryRefreshSummary: library.libraryRefreshSummary ?? null,
    dismissLibraryRefreshSummary: library.dismissLibraryRefreshSummary,
    autoFetchCoversBg: backup.autoFetchCoversBg ?? true,
    onToggleAutoFetchCoversBg: backup.handleToggleAutoFetchCoversBg,
    onTriggerBackgroundCoverFetch: backup.handleTriggerBackgroundCoverFetch,
    coverSyncProgress: backup.coverSyncProgress,
  };

  const integrationsProps: IntegrationsSettingsViewProps = {
    loc,
    discordRpcEnabled: backup.discordRpcEnabled,
    discordRpcConnected: backup.discordRpcConnected,
    discordClientId: backup.discordClientId,
    onToggleDiscordRpc: backup.handleToggleDiscordRpc,
    onSaveDiscordClientId: backup.handleSaveDiscordClientId,
    listenbrainzEnabled: backup.listenbrainzEnabled,
    listenbrainzToken: backup.listenbrainzToken,
    listenbrainzUser: backup.listenbrainzUser,
    listenbrainzStatusMsg: backup.listenbrainzStatusMsg,
    listenbrainzTesting: backup.listenbrainzTesting,
    onToggleListenbrainz: backup.handleToggleListenbrainz,
    onListenbrainzTokenChange: backup.handleListenbrainzTokenChange,
    onTestListenbrainz: backup.handleTestListenbrainz,
    lastfmEnabled: backup.lastfmEnabled,
    lastfmUsername: backup.lastfmUsername,
    lastfmSessionKey: backup.lastfmSessionKey,
    lastfmPendingToken: backup.lastfmPendingToken,
    lastfmTesting: backup.lastfmTesting,
    lastfmStatusMsg: backup.lastfmStatusMsg,
    lastfmCustomKey: backup.lastfmCustomKey,
    lastfmCustomSecret: backup.lastfmCustomSecret,
    onToggleLastfm: backup.handleToggleLastfm,
    onConnectLastfm: backup.handleConnectLastfm,
    onConfirmLastfmAuth: backup.handleConfirmLastfmAuth,
    onDisconnectLastfm: backup.handleDisconnectLastfm,
    onManualLastfmSessionKeyChange: backup.handleManualLastfmSessionKeyChange,
    onValidateLastfmSession: backup.handleValidateLastfmSession,
    onSaveLastfmCustomKeys: backup.handleSaveLastfmCustomKeys,
  };

  const dataProps: DataSettingsViewProps = {
    loc,
    onExportBackup: backup.handleExportProfileBackup,
    onImportBackup: backup.handleImportProfileBackup,
    jsonExportContent: themes.jsonExportContent,
    onExportTheme: themes.handleExportTheme,
    jsonImportContent: themes.jsonImportContent,
    onJsonImportContentChange: themes.setJsonImportContent,
    onImportTheme: themes.handleImportTheme,
  };

  const providersProps: ProvidersSettingsViewProps = {
    loc,
    showMessage: params.showMessage,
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
    progress: updateManager.progress,
    error: updateManager.error,
    isSkipped: updateManager.isSkipped,
    autoCheckEnabled: updateManager.autoCheckEnabled,
    onCheckNow: () => void updateManager.checkNow(),
    onInstall: () => void updateManager.install(),
    onRestart: () => void updateManager.restart(),
    onSkip: () => void updateManager.skip(),
    onToggleAutoCheck: (enabled) => void updateManager.setAutoCheck(enabled),
  };

  const aboutProps: AboutSettingsViewProps = {
    appIconStyle: about.appIconStyle,
    appVersion: params.appVersion,
    buildInfo: updateManager.buildInfo,
    language,
    loc,
    onOpenHealthCheck: () => about.setIsHealthCheckModalOpen(true),
  };

  return {
    generalProps,
    appearanceProps,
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
