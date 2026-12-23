import { useCallback } from 'react';
import { useModalActions, useModalState, usePreferencesState } from '../../contexts/appContexts';
import { AppSettingsModal } from './AppSettingsModal';
import { useAppSettingsModalProps } from './useAppSettingsModalProps';

/** The settings window. Its props are put together only while it is open. */
export function AppSettingsHost() {
  const { loc, updateManager } = usePreferencesState();
  const { settingsTab } = useModalState();
  const { setIsSettingsOpen, setSettingsTab } = useModalActions();
  const close = useCallback(() => setIsSettingsOpen(false), [setIsSettingsOpen]);

  return (
    <AppSettingsModal
      isOpen
      onClose={close}
      activeTab={settingsTab}
      onSelectTab={setSettingsTab}
      loc={loc}
      updateAvailable={updateManager.hasUpdate}
      {...useAppSettingsModalProps()}
    />
  );
}
