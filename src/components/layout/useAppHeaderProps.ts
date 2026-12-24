import { useMemo } from 'react';
import { useShallowMemo } from '../../hooks/useShallowMemo';
import type { AppHeaderProps } from './AppHeader';
import type { useModalManager } from '../../hooks/useModalManager';
import type { useThemeManager } from '../../hooks/useThemeManager';
import type { Translations, Language } from '../../i18n';
import type { LibrarySummary } from '../../types/library';
import type { MainTabType } from './AppNavbar';
import type { Playlist } from '../../types/playlist';

export interface UseAppHeaderPropsOptions {
  updateAvailable: boolean;
  updateTitle: string;
  themeManager: Pick<ReturnType<typeof useThemeManager>, 'appIconStyle'>;
  modalManager: Pick<
    ReturnType<typeof useModalManager>,
    'isSettingsOpen' | 'setIsSettingsOpen' | 'setIsCommandPaletteOpen'
  >;
  activeTab: MainTabType;
  setActiveTab: (tab: MainTabType) => void;
  librarySummary: LibrarySummary;
  playlists: Playlist[];
  language: Language;
  loc: Translations;
}

export function useAppHeaderProps(options: UseAppHeaderPropsOptions): AppHeaderProps {
  const {
    updateAvailable,
    updateTitle,
    themeManager,
    modalManager,
    activeTab,
    setActiveTab,
    librarySummary,
    playlists,
    language,
    loc,
  } = options;

  const { isSettingsOpen, setIsSettingsOpen, setIsCommandPaletteOpen } = modalManager;
  const trackCount = librarySummary.total_tracks;

  const props = useMemo<AppHeaderProps>(() => ({
    updateAvailable,
    updateTitle,
    appIconStyle: themeManager.appIconStyle,
    activeTab,
    onSelectTab: (tab) => setActiveTab(tab),
    trackCount,
    playlistCount: playlists.length,
    language,
    loc,
    onOpenCommandPalette: () => setIsCommandPaletteOpen(true),
    isSettingsOpen,
    onOpenSettings: () => setIsSettingsOpen(true),
  }), [
    updateAvailable,
    updateTitle,
    themeManager.appIconStyle,
    activeTab,
    setActiveTab,
    trackCount,
    playlists.length,
    language,
    loc,
    isSettingsOpen,
    setIsSettingsOpen,
    setIsCommandPaletteOpen,
  ]);

  return useShallowMemo(props);
}
