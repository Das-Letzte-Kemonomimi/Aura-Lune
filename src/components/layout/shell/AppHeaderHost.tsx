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
import { useAppHeaderProps } from '../useAppHeaderProps';

/** The top bar. */
export function AppHeaderHost() {
  const { updateManager, appIconStyle, language, loc } = usePreferencesState();
  const { activeTab } = useShellState();
  const { setActiveTab } = useShellActions();
  const { isSettingsOpen } = useModalState();
  const { setIsSettingsOpen, setIsCommandPaletteOpen } = useModalActions();
  const { librarySummary, playlists } = useLibraryState();

  const props = useAppHeaderProps({
    updateAvailable: updateManager.hasUpdate,
    updateTitle: updateManager.installed
      ? updateManager.previousVersion
        ? fmt(loc.updates.previousReady, updateManager.previousVersion)
        : loc.updates.badgeInstalledTitle
      : fmt(loc.updates.badgeTitle, updateManager.info?.latest_version ?? ''),
    themeManager: { appIconStyle },
    modalManager: { isSettingsOpen, setIsSettingsOpen, setIsCommandPaletteOpen },
    // Tabs that redirect to Settings are replaced with `player` right away (`useShellDomain`).
    activeTab: isMainTab(activeTab) ? activeTab : 'player',
    setActiveTab,
    librarySummary,
    playlists,
    language,
    loc,
  });

  return <AppHeader {...props} />;
}
