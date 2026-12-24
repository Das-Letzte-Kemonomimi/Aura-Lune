import React from 'react';
import { SettingsModal, type SettingsTab } from './SettingsModal';
import { GeneralSettingsView, type GeneralSettingsViewProps } from './GeneralSettingsView';
import { AppearanceSettingsView, type AppearanceSettingsViewProps } from './AppearanceSettingsView';
import { PlayerSettingsView, type PlayerSettingsViewProps } from './PlayerSettingsView';
import { PlaybackSettingsView, type PlaybackSettingsViewProps } from './PlaybackSettingsView';
import { OutputSettingsView, type OutputSettingsViewProps } from './OutputSettingsView';
import { EngineSettingsView, type EngineSettingsViewProps } from './EngineSettingsView';
import { LibrarySettingsView, type LibrarySettingsViewProps } from './LibrarySettingsView';
import { IntegrationsSettingsView, type IntegrationsSettingsViewProps } from './IntegrationsSettingsView';
import { ProvidersSettingsView, type ProvidersSettingsViewProps } from './ProvidersSettingsView';
import { DataSettingsView, type DataSettingsViewProps } from './DataSettingsView';
import { ToolsSettingsView, type ToolsSettingsViewProps } from './ToolsSettingsView';
import { UpdatesSettingsView, type UpdatesSettingsViewProps } from './UpdatesSettingsView';
import { AboutSettingsView, type AboutSettingsViewProps } from './AboutSettingsView';
import { ShortcutsSettingsView } from './ShortcutsSettingsView';
import { type Translations } from '../../i18n';

export interface AppSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: SettingsTab;
  onSelectTab: (tab: SettingsTab) => void;
  loc: Translations;
  generalProps: GeneralSettingsViewProps;
  appearanceProps: AppearanceSettingsViewProps;
  playerProps: PlayerSettingsViewProps;
  playbackProps: PlaybackSettingsViewProps;
  audioProps: OutputSettingsViewProps;
  engineProps: EngineSettingsViewProps;
  libraryProps: LibrarySettingsViewProps;
  integrationsProps: IntegrationsSettingsViewProps;
  providersProps: ProvidersSettingsViewProps;
  dataProps: DataSettingsViewProps;
  toolsProps: ToolsSettingsViewProps;
  updatesProps: UpdatesSettingsViewProps;
  aboutProps: AboutSettingsViewProps;
  updateAvailable?: boolean;
}

export const AppSettingsModal: React.FC<AppSettingsModalProps> = ({
  isOpen,
  onClose,
  activeTab,
  onSelectTab,
  loc,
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
  updateAvailable,
}) => {
  return (
    <SettingsModal
      isOpen={isOpen}
      onClose={onClose}
      activeTab={activeTab}
      onSelectTab={onSelectTab}
      loc={loc}
      updateAvailable={updateAvailable}
      appVersion={aboutProps.appVersion}
    >
      {activeTab === 'general' && <GeneralSettingsView {...generalProps} />}
      {activeTab === 'appearance' && <AppearanceSettingsView {...appearanceProps} />}
      {activeTab === 'player' && <PlayerSettingsView {...playerProps} />}
      {activeTab === 'shortcuts' && <ShortcutsSettingsView loc={loc} />}
      {activeTab === 'playback' && <PlaybackSettingsView {...playbackProps} />}
      {activeTab === 'audio' && <OutputSettingsView {...audioProps} />}
      {activeTab === 'engine' && <EngineSettingsView {...engineProps} />}
      {activeTab === 'library' && <LibrarySettingsView {...libraryProps} />}
      {activeTab === 'integrations' && <IntegrationsSettingsView {...integrationsProps} />}
      {activeTab === 'providers' && <ProvidersSettingsView {...providersProps} />}
      {activeTab === 'data' && <DataSettingsView {...dataProps} />}
      {activeTab === 'tools' && <ToolsSettingsView {...toolsProps} />}
      {activeTab === 'updates' && <UpdatesSettingsView {...updatesProps} />}
      {activeTab === 'about' && <AboutSettingsView {...aboutProps} />}
    </SettingsModal>
  );
};
