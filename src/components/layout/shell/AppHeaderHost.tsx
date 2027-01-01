import { useCallback } from 'react';
import {
  useLibraryState,
  useModalActions,
  useModalState,
  usePreferencesState,
  useShellActions,
  useShellState,
} from '../../../contexts/appContexts';
import { isMainTab } from '../../../types/navigation';
import { fmt } from '../../../utils/fmt';
import { AppHeader } from '../AppHeader';

/** The top bar. */
export function AppHeaderHost() {
  const { updateManager, appIconStyle, loc } = usePreferencesState();
  const { activeTab } = useShellState();
  const { setActiveTab } = useShellActions();
  const { isSettingsOpen } = useModalState();
  const { setIsSettingsOpen, setIsCommandPaletteOpen } = useModalActions();
  const { librarySummary, playlists } = useLibraryState();
  const openCommandPalette = useCallback(() => setIsCommandPaletteOpen(true), [setIsCommandPaletteOpen]);
  const openSettings = useCallback(() => setIsSettingsOpen(true), [setIsSettingsOpen]);

  const { hasUpdate, installed, previousVersion, info } = updateManager;
  let updateTitle: string | null = null;
  if (installed) {
    updateTitle = previousVersion ? fmt(loc.updates.previousReady, previousVersion) : loc.updates.badgeInstalledTitle;
  } else if (hasUpdate) {
    updateTitle = fmt(loc.updates.badgeTitle, info?.latest_version ?? '');
  }

  return (
    <AppHeader
      updateTitle={updateTitle}
      appIconStyle={appIconStyle}
      // Tabs that redirect to Settings are replaced with `player` right away (`useShellDomain`).
      activeTab={isMainTab(activeTab) ? activeTab : 'player'}
      onSelectTab={setActiveTab}
      trackCount={librarySummary.total_tracks}
      playlistCount={playlists.length}
      loc={loc}
      onOpenCommandPalette={openCommandPalette}
      isSettingsOpen={isSettingsOpen}
      onOpenSettings={openSettings}
    />
  );
}
