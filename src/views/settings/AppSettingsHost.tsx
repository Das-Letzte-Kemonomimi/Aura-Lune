import type { ReactNode } from 'react';
import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  useModalState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
  useShellState,
} from '../../contexts/appContexts';
import type { SettingsTab } from '../../types/navigation';
import { AboutSettingsView } from './AboutSettingsView';
import { AppearanceSettingsView } from './AppearanceSettingsView';
import { DataSettingsView } from './DataSettingsView';
import { EngineSettingsView } from './EngineSettingsView';
import { GeneralSettingsView } from './GeneralSettingsView';
import { IntegrationsSettingsView } from './IntegrationsSettingsView';
import { LibrarySettingsView } from './LibrarySettingsView';
import { OutputSettingsView } from './OutputSettingsView';
import { PlaybackSettingsView } from './PlaybackSettingsView';
import { PlayerSettingsView } from './PlayerSettingsView';
import { ProvidersSettingsView } from './ProvidersSettingsView';
import { SettingsModal } from './SettingsModal';
import { ShortcutsSettingsView } from './ShortcutsSettingsView';
import { ToolsSettingsView } from './ToolsSettingsView';
import { UpdatesSettingsView } from './UpdatesSettingsView';

/** The settings window: the one place that joins its pages to the app contexts. */
export function AppSettingsHost() {
  const prefs = usePreferencesState();
  const setPrefs = usePreferencesActions();
  const { isDraggingWallpaper } = useShellState();
  const { setIsBigScreen } = useShellActions();
  const { settingsTab } = useModalState();
  const { setIsSettingsOpen, setSettingsTab, setIsOnboardingOpen, setIsHealthCheckModalOpen } = useModalActions();
  const dsp = useDspState();
  const setDsp = useDspActions();
  const library = useLibraryState();
  const setLibrary = useLibraryActions();
  const { language, loc, updateManager } = prefs;
  const { showMessage } = setPrefs;

  const openHealthCheck = () => setIsHealthCheckModalOpen(true);

  const pages: Record<SettingsTab, ReactNode> = {
    general: (
      <GeneralSettingsView
        {...prefs}
        onLanguageChange={setPrefs.changeLanguage}
        onToggleRestoreSessionOnStartup={setPrefs.handleToggleRestoreSessionOnStartup}
        onToggleCloseToTray={setPrefs.handleToggleCloseToTray}
        onToggleDesktopNotifications={() =>
          setPrefs.setDesktopNotificationsEnabled(!prefs.desktopNotificationsEnabled)
        }
        onSetAlbumPlaybackMode={setPrefs.setAlbumPlaybackMode}
        onToggleListeningHistory={() => setPrefs.setListeningHistoryEnabled(!prefs.listeningHistoryEnabled)}
        onOpenOnboarding={() => {
          // Setup shows the wallpaper through, so nothing may stay open behind it.
          setIsSettingsOpen(false);
          setIsBigScreen(false);
          setIsOnboardingOpen(true);
        }}
      />
    ),
    appearance: (
      <AppearanceSettingsView
        {...prefs}
        onToggleGlow={() => setPrefs.setButtonGlowEnabled((prev) => !prev)}
        onResetScale={setPrefs.handleResetScale}
        onSelectScale={setPrefs.handleSelectScale}
        onSelectTheme={setPrefs.handleSelectTheme}
        onImportTheme={setPrefs.handleImportTheme}
        onExportTheme={setPrefs.handleExportTheme}
        onDeleteTheme={setPrefs.handleDeleteTheme}
        onRestoreTheme={setPrefs.handleRestoreTheme}
        onCustomBgPathChange={setPrefs.setCustomBgPath}
        isExternalWallpaperDrag={isDraggingWallpaper}
        onPickWallpaperFromDisk={setPrefs.handlePickWallpaperFromDisk}
        onWallpaperDrop={setPrefs.handleWallpaperDrop}
        onUploadBgImage={setPrefs.handleUploadBgImage}
        onRemoveBgImage={setPrefs.handleRemoveBgImage}
        onThemeOverlayChange={setPrefs.handleThemeOverlayChange}
        onThemeBlurChange={setPrefs.handleThemeBlurChange}
        onSelectIconStyle={setPrefs.handleSelectIconStyle}
        onSetVolumeOsdPosition={setPrefs.setVolumeOsdPosition}
      />
    ),
    player: (
      <PlayerSettingsView
        {...prefs}
        visualMode={prefs.nowPlayingVisualMode}
        onSelectVisualMode={setPrefs.handleSelectNowPlayingVisualMode}
        onSelectVinylRpm={setPrefs.handleSelectVinylRpm}
        onSelectTapeSpeed={setPrefs.handleSelectTapeSpeed}
        onSelectTapeType={setPrefs.handleSelectTapeType}
        onSelectAmbienceMode={setPrefs.selectAmbienceMode}
        onOpenAppearance={() => setSettingsTab('appearance')}
      />
    ),
    shortcuts: <ShortcutsSettingsView loc={loc} />,
    playback: (
      <PlaybackSettingsView
        {...prefs}
        {...dsp}
        onCrossfadeDurationChange={setDsp.handleCrossfadeDurationChange}
        onToggleAutoplay={setDsp.handleToggleAutoplay}
        onToggleSeekFade={setDsp.handleToggleSeekFade}
        onSetSilenceTrimming={setDsp.handleSetSilenceTrimming}
        onToggleInstantVolume={() => setPrefs.setInstantVolume(!prefs.instantVolume)}
        onSetVolumeUnit={setPrefs.handleSetVolumeUnit}
        onSetVolumeCurve={setPrefs.handleSetVolumeCurve}
        onSetReplayGain={setDsp.handleSetReplayGain}
        onToggleReplaygainScanWriteTags={() => setDsp.setReplaygainScanWriteTags((prev) => !prev)}
        onScanLibraryReplayGain={setDsp.handleScanLibraryReplayGain}
      />
    ),
    audio: (
      <OutputSettingsView
        {...dsp}
        loc={loc}
        onOpenHealthCheck={openHealthCheck}
        onRefreshDevices={setDsp.refreshDevices}
        onRefreshOutputs={setDsp.refreshOutputs}
        onSelectOutput={setDsp.handleSelectOutput}
        onRefreshSoundProfiles={setDsp.refreshSoundProfiles}
        onRememberSoundProfile={setDsp.rememberSoundProfile}
        onForgetSoundProfile={setDsp.forgetSoundProfile}
        onDisableProAudio={setDsp.handleDisableProAudio}
        onEnableProAudio={setDsp.handleEnableProAudio}
        onSetCardProfile={setDsp.handleSetCardProfile}
        onSetBluetoothCodec={setDsp.handleSetBluetoothCodec}
      />
    ),
    engine: (
      <EngineSettingsView
        {...dsp}
        loc={loc}
        onToggleEqAutoStartup={() => void setDsp.handleToggleEqAutoStartup()}
        onToggleDspAutoStartup={setDsp.handleToggleDspAutoStartup}
        onSetDefaultDspEngine={setDsp.handleSetDefaultDspEngine}
        onSetAudioBuffer={setDsp.handleSetAudioBuffer}
        onSetDspBlockSize={setDsp.handleSetDspBlockSize}
        onSetCrossfeed={setDsp.handleSetCrossfeed}
      />
    ),
    library: (
      <LibrarySettingsView
        {...library}
        loc={loc}
        downloads={library.downloadsManager}
        onReloadLibraryFolders={setLibrary.reloadLibraryFolders}
        onAddLibraryFolder={setLibrary.handleAddLibraryFolder}
        onRemoveLibraryFolder={setLibrary.handleRemoveLibraryFolder}
        onCheckLibraryFolders={setLibrary.handleCheckLibraryFolders}
        onFullScan={setLibrary.startLibraryRefresh}
        onToggleCheckLibraryOnStartup={setLibrary.handleToggleCheckLibraryOnStartup}
        onToggleWatchLibraryFolders={setLibrary.handleToggleWatchLibraryFolders}
        dismissLibraryRefreshSummary={setLibrary.dismissLibraryRefreshSummary}
        autoFetchCoversBg={prefs.autoFetchCoversBg}
        onToggleAutoFetchCoversBg={setPrefs.handleToggleAutoFetchCoversBg}
        onTriggerBackgroundCoverFetch={setLibrary.handleTriggerBackgroundCoverFetch}
      />
    ),
    integrations: (
      <IntegrationsSettingsView
        {...prefs}
        onToggleDiscordRpc={setPrefs.handleToggleDiscordRpc}
        onSaveDiscordClientId={setPrefs.handleSaveDiscordClientId}
        onToggleListenbrainz={setPrefs.handleToggleListenbrainz}
        onListenbrainzTokenChange={setPrefs.handleListenbrainzTokenChange}
        onTestListenbrainz={setPrefs.handleTestListenbrainz}
        onToggleLastfm={setPrefs.handleToggleLastfm}
        onConnectLastfm={setPrefs.handleConnectLastfm}
        onConfirmLastfmAuth={setPrefs.handleConfirmLastfmAuth}
        onDisconnectLastfm={setPrefs.handleDisconnectLastfm}
        onManualLastfmSessionKeyChange={setPrefs.handleManualLastfmSessionKeyChange}
        onValidateLastfmSession={setPrefs.handleValidateLastfmSession}
        onSaveLastfmCustomKeys={setPrefs.handleSaveLastfmCustomKeys}
      />
    ),
    providers: <ProvidersSettingsView loc={loc} showMessage={showMessage} />,
    data: (
      <DataSettingsView
        loc={loc}
        language={language}
        showMessage={showMessage}
        onDataChanged={setLibrary.reloadRestoredData}
        libraryRefresh={library.libraryRefresh}
      />
    ),
    tools: <ToolsSettingsView language={language} loc={loc} />,
    updates: <UpdatesSettingsView language={language} loc={loc} updates={updateManager} />,
    about: (
      <AboutSettingsView
        loc={loc}
        appIconStyle={prefs.appIconStyle}
        appVersion={prefs.appVersion}
        buildInfo={updateManager.buildInfo}
        onOpenHealthCheck={openHealthCheck}
        showMessage={showMessage}
      />
    ),
  };

  return (
    <SettingsModal
      onClose={() => setIsSettingsOpen(false)}
      activeTab={settingsTab}
      onSelectTab={setSettingsTab}
      loc={loc}
      updateAvailable={updateManager.hasUpdate}
      appVersion={prefs.appVersion}
    >
      {pages[settingsTab]}
    </SettingsModal>
  );
}
