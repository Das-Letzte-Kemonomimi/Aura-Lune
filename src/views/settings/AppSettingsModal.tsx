import React from 'react';
import { SettingsModal, type SettingsTab } from './SettingsModal';
import { GeneralSettingsView, type GeneralSettingsViewProps } from './GeneralSettingsView';
import { AppearanceSettingsView, type AppearanceSettingsViewProps } from './AppearanceSettingsView';
import { PlaybackSettingsView, type PlaybackSettingsViewProps } from './PlaybackSettingsView';
import { AudioEngineSettingsView, type AudioEngineSettingsViewProps } from './AudioEngineSettingsView';
import { LibrarySettingsView, type LibrarySettingsViewProps } from './LibrarySettingsView';
import { IntegrationsSettingsView, type IntegrationsSettingsViewProps } from './IntegrationsSettingsView';
import { ProvidersSettingsView, type ProvidersSettingsViewProps } from './ProvidersSettingsView';
import { TranscodeSettingsView, type TranscodeSettingsViewProps } from './TranscodeSettingsView';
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
  playbackProps: PlaybackSettingsViewProps;
  audioProps: AudioEngineSettingsViewProps;
  libraryProps: LibrarySettingsViewProps;
  integrationsProps: IntegrationsSettingsViewProps;
  providersProps: ProvidersSettingsViewProps;
  transcodeProps: TranscodeSettingsViewProps;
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
  playbackProps,
  audioProps,
  libraryProps,
  integrationsProps,
  providersProps,
  transcodeProps,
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
    >
      {activeTab === 'general' && <GeneralSettingsView {...generalProps} />}
      {activeTab === 'appearance' && <AppearanceSettingsView {...appearanceProps} />}
      {activeTab === 'shortcuts' && <ShortcutsSettingsView loc={loc} />}
      {activeTab === 'playback' && <PlaybackSettingsView {...playbackProps} />}
      {activeTab === 'audio' && <AudioEngineSettingsView {...audioProps} />}
      {activeTab === 'library' && <LibrarySettingsView {...libraryProps} />}
      {activeTab === 'integrations' && <IntegrationsSettingsView {...integrationsProps} />}
      {activeTab === 'providers' && <ProvidersSettingsView {...providersProps} />}
      {activeTab === 'export' && <TranscodeSettingsView {...transcodeProps} />}
      {activeTab === 'data' && <DataSettingsView {...dataProps} />}
      {activeTab === 'tools' && <ToolsSettingsView {...toolsProps} />}
      {activeTab === 'updates' && <UpdatesSettingsView {...updatesProps} />}
      {activeTab === 'about' && <AboutSettingsView {...aboutProps} />}
    </SettingsModal>
  );
};
