import React from 'react';
import { Settings } from '../../components/ui/icons';
import { Button, SegmentedControl, SettingRow, SettingsGroup } from '../../components/ui';
import { LanguageSelector } from '../../components/common/LanguageSelector';
import { type Language } from '../../i18n';
import type { AlbumPlaybackBehavior } from '../../types/player';
import type { AudioSettingsProps } from './audio/audioSettingsProps';
import { SettingsPage } from './SettingsPage';
import { ToggleRow } from './ToggleRow';

export type GeneralSettingsViewProps = Pick<
  AudioSettingsProps,
  | 'loc'
  | 'language'
  | 'restoreSessionOnStartup'
  | 'onToggleRestoreSessionOnStartup'
  | 'desktopNotificationsEnabled'
  | 'onToggleDesktopNotifications'
  | 'albumPlaybackMode'
  | 'onSetAlbumPlaybackMode'
  | 'listeningHistoryEnabled'
  | 'onToggleListeningHistory'
> & {
  onLanguageChange: (lang: Language) => void;
  closeToTray: boolean;
  onToggleCloseToTray: (enabled: boolean) => void;
  onOpenOnboarding: () => void;
};

/** General: language, start-up and window behaviour, notifications, album click mode, Recap and the welcome wizard. */
export const GeneralSettingsView: React.FC<GeneralSettingsViewProps> = ({
  loc,
  language,
  onLanguageChange,
  restoreSessionOnStartup,
  onToggleRestoreSessionOnStartup,
  closeToTray,
  onToggleCloseToTray,
  desktopNotificationsEnabled,
  onToggleDesktopNotifications,
  albumPlaybackMode,
  onSetAlbumPlaybackMode,
  listeningHistoryEnabled,
  onToggleListeningHistory,
  onOpenOnboarding,
}) => {
  const albumModes: { value: AlbumPlaybackBehavior; label: string }[] = [
    { value: 'replace', label: loc.settings.albumModeReplace },
    { value: 'append', label: loc.settings.albumModeAppend },
    { value: 'single', label: loc.settings.albumModeSingle },
  ];

  return (
    <SettingsPage title={loc.settings.nav.general} icon={<Settings />}>
      <SettingsGroup label={loc.settings.language}>
        <SettingRow
          compact
          title={loc.settings.language}
          control={<LanguageSelector currentLang={language} onLanguageChange={onLanguageChange} />}
        />
      </SettingsGroup>

      <SettingsGroup label={loc.settings.group.startup}>
        <ToggleRow
          title={loc.settings.restoreSessionTitle}
          checked={restoreSessionOnStartup}
          onChange={onToggleRestoreSessionOnStartup}
        />
        <ToggleRow
          title={loc.settings.closeToTray}
          checked={closeToTray}
          onChange={onToggleCloseToTray}
        />
      </SettingsGroup>

      <SettingsGroup label={loc.settings.group.behaviour}>
        <ToggleRow
          title={loc.settings.desktopNotificationsTitle}
          checked={desktopNotificationsEnabled}
          onChange={onToggleDesktopNotifications}
        />
        <SettingRow
          compact
          title={loc.settings.albumPlaybackTitle}
          control={
            <SegmentedControl
              size="sm"
              label={loc.settings.albumPlaybackTitle}
              items={albumModes}
              value={albumPlaybackMode}
              onChange={onSetAlbumPlaybackMode}
            />
          }
        />
        <ToggleRow
          title={loc.settings.recapTitle}
          description={loc.settings.recapDesc}
          checked={listeningHistoryEnabled}
          onChange={onToggleListeningHistory}
        />
        <SettingRow
          compact
          title={loc.settings.aboutOnboardingTitle}
          control={<Button onClick={onOpenOnboarding}>{loc.settings.aboutOnboardingBtn}</Button>}
        />
      </SettingsGroup>
    </SettingsPage>
  );
};
