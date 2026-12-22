import { useMemo } from 'react';
import { useShallowMemo } from '../../hooks/useShallowMemo';
import type { AppHeaderProps } from './AppHeader';
import type { useModalManager } from '../../hooks/useModalManager';
import type { useThemeManager } from '../../hooks/useThemeManager';
import type { Translations, Language } from '../../i18n';
import type { LibrarySummary, TrackRecord } from '../../types/library';
import type { MainTabType } from './AppNavbar';
import type { Playlist } from '../../types/playlist';

export interface UseAppHeaderPropsOptions {
  appVersion: string;
  updateAvailable: boolean;
  updateTitle: string;
  onOpenUpdates: () => void;
  themeManager: ReturnType<typeof useThemeManager>;
  modalManager: ReturnType<typeof useModalManager>;
  activeTab: MainTabType;
  setActiveTab: (tab: MainTabType) => void;
  tracks: TrackRecord[];
  librarySummary?: LibrarySummary | null;
  playlists: Playlist[];
  language: Language;
  loc: Translations;
}

export function useAppHeaderProps(options: UseAppHeaderPropsOptions): AppHeaderProps {
  const {
    appVersion,
    updateAvailable,
    updateTitle,
    onOpenUpdates,
    themeManager,
    modalManager,
    activeTab,
    setActiveTab,
    tracks,
    librarySummary,
    playlists,
    language,
    loc,
  } = options;

  const { isSettingsOpen, setIsSettingsOpen, setIsCommandPaletteOpen } = modalManager;
  const trackCount = tracks.length === 0 && librarySummary ? librarySummary.total_tracks : tracks.length;

  const props = useMemo<AppHeaderProps>(() => ({
    appVersion,
    updateAvailable,
    updateTitle,
    onOpenUpdates,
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
    appVersion,
    updateAvailable,
    updateTitle,
    onOpenUpdates,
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
