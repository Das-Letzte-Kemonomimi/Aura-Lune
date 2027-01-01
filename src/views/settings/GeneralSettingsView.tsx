import React from 'react';
import { Settings } from '../../components/ui/icons';
import { Button, SettingRow, SettingsGroup } from '../../components/ui';
import { LanguageSelector } from '../../components/common/LanguageSelector';
import type { Language, Translations } from '../../i18n';
import type { AlbumPlaybackBehavior } from '../../types/player';
import { SegmentedRow } from './ChoiceRow';
import { SettingsPage } from './SettingsPage';
import { ToggleRow } from './ToggleRow';

export interface GeneralSettingsViewProps {
  loc: Translations;
  language: Language;
  onLanguageChange: (lang: Language) => void;
  restoreSessionOnStartup: boolean;
  onToggleRestoreSessionOnStartup: () => void;
  closeToTray: boolean;
  onToggleCloseToTray: (enabled: boolean) => void;
  desktopNotificationsEnabled: boolean;
  onToggleDesktopNotifications: () => void;
  albumPlaybackMode: AlbumPlaybackBehavior;
  onSetAlbumPlaybackMode: (mode: AlbumPlaybackBehavior) => void;
  listeningHistoryEnabled: boolean;
  onToggleListeningHistory: () => void;
  onOpenOnboarding: () => void;
}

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
}) => (
  <SettingsPage title={loc.settings.nav.general} icon={<Settings />}>
    <SettingsGroup label={loc.settings.group.interface}>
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
      <SegmentedRow
        title={loc.settings.albumPlaybackTitle}
        items={[
          { value: 'replace', label: loc.settings.albumModeReplace },
          { value: 'append', label: loc.settings.albumModeAppend },
          { value: 'single', label: loc.settings.albumModeSingle },
        ]}
        value={albumPlaybackMode}
        onChange={onSetAlbumPlaybackMode}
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
        control={
          <Button size="sm" onClick={onOpenOnboarding}>
            {loc.settings.aboutOnboardingBtn}
          </Button>
        }
      />
    </SettingsGroup>
  </SettingsPage>
);
