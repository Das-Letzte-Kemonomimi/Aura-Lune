import { useCallback, useState } from 'react';
import { parseBoolean, usePersistedState } from './usePersistedState';
import { useWindowEvent } from './useWindowEvent';
import { OPEN_SETTINGS_EVENT } from '../state/settingsNavigation';
import type { AlbumRecord, TrackRecord } from '../types/player';
import type { TrackStatsData } from '../types/library';

import { normalizeSettingsTab, type LegacySettingsTab, type SettingsTab } from '../types/navigation';
export type AnalysisTab = 'audio' | 'chords' | 'pianoroll' | 'stems' | 'projects' | 'models';

export interface CoverPickerState {
  isOpen: boolean;
  albumId: number;
  title: string;
  artist: string;
}

export function useModalManager() {
  // Modal visibility states
  const [isSaveQueueModalOpen, setIsSaveQueueModalOpen] = useState(false);
  const [isAddStationModalOpen, setIsAddStationModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  // The last open settings tab is remembered; legacy ids from older entry points are mapped to the new tabs.
  const [settingsTab, setPersistedSettingsTab] = usePersistedState<SettingsTab>('auralune_settings_tab', 'general', {
    parse: normalizeSettingsTab,
  });
  const setSettingsTab = useCallback(
    (tab: SettingsTab | LegacySettingsTab) => setPersistedSettingsTab(normalizeSettingsTab(tab)),
    [setPersistedSettingsTab],
  );
  const [showDownloadHub, setShowDownloadHub] = useState(false);
  const [isQuickLoadOpen, setIsQuickLoadOpen] = useState(false);
  const [onboardingCompleted, setOnboardingCompleted] = usePersistedState<boolean>(
    'auralune_onboarding_completed',
    false,
    { parse: parseBoolean },
  );
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(() => !onboardingCompleted);
  const completeOnboarding = useCallback(() => {
    setOnboardingCompleted(true);
    setIsOnboardingOpen(false);
  }, [setOnboardingCompleted]);
  const [isRecapModalOpen, setIsRecapModalOpen] = useState(false);
  const [isKeyBpmModalOpen, setIsKeyBpmModalOpen] = useState(false);
  const [isAnalysisModalOpen, setIsAnalysisModalOpen] = useState(false);
  const [isStemStudioOpen, setIsStemStudioOpen] = useState(false);
  const [activeStemProjectId, setActiveStemProjectId] = useState<number | null>(null);
  const [isCreateStemProjectOpen, setIsCreateStemProjectOpen] = useState(false);
  const [createStemProjectTrack, setCreateStemProjectTrack] = useState<TrackRecord | null>(null);
  const [isAudioPathModalOpen, setIsAudioPathModalOpen] = useState(false);
  const [isLoFiModalOpen, setIsLoFiModalOpen] = useState(false);
  const [isHealthCheckModalOpen, setIsHealthCheckModalOpen] = useState(false);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [isDuplicateFinderOpen, setIsDuplicateFinderOpen] = useState(false);
  const [isFileRenamerOpen, setIsFileRenamerOpen] = useState(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const [isSoundscapeOpen, setIsSoundscapeOpen] = useState(false);
  const [isHarmonicSuggesterOpen, setIsHarmonicSuggesterOpen] = useState(false);
  const [isAutoEqOpen, setIsAutoEqOpen] = useState(false);
  const [isParametricEqOpen, setIsParametricEqOpen] = useState(false);
  const [isDynamicsStudioOpen, setIsDynamicsStudioOpen] = useState(false);
  const [tagEditorTrack, setTagEditorTrack] = useState<TrackRecord | null>(null);
  const [statsModalTrack, setStatsModalTrack] = useState<TrackStatsData | null>(null);
  const [isLoopEditorOpen, setIsLoopEditorOpen] = useState(false);
  const [isPracticeModeOpen, setIsPracticeModeOpen] = useState(false);
  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  const [trackToAddToPlaylist, setTrackToAddToPlaylist] = useState<TrackRecord | null>(null);
  const [coverPickerState, setCoverPickerState] = useState<CoverPickerState | null>(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isCueModalOpen, setIsCueModalOpen] = useState(false);
  const [isBookmarksModalOpen, setIsBookmarksModalOpen] = useState(false);
  const [isSleepTimerOpen, setIsSleepTimerOpen] = useState(false);
  // The floating lyrics never open on their own when the app starts.
  const [showDesktopLyrics, setShowDesktopLyrics] = useState(false);

  const closeTrackStats = useCallback(() => {
    setStatsModalTrack(null);
  }, []);

  const openAddToPlaylist = useCallback((track: TrackRecord) => {
    setTrackToAddToPlaylist(track);
    setShowPlaylistModal(true);
  }, []);

  const closeAddToPlaylist = useCallback(() => {
    setTrackToAddToPlaylist(null);
    setShowPlaylistModal(false);
  }, []);

  /** The cover picker for an album; one without an id only gets a cover for now. */
  const handleOpenCoverPicker = useCallback(
    ({ id, title, album_artist: artist }: AlbumRecord) =>
      setCoverPickerState({ isOpen: true, albumId: id, title, artist }),
    [],
  );

  const closeCoverPicker = useCallback(() => {
    setCoverPickerState(null);
  }, []);

  const openCreateStemProject = useCallback((track: TrackRecord | null) => {
    setCreateStemProjectTrack(track);
    setIsCreateStemProjectOpen(true);
  }, []);

  const openStemProject = useCallback((projectId: number) => {
    setActiveStemProjectId(projectId);
    setIsStemStudioOpen(true);
  }, []);

  const toggleDesktopLyrics = useCallback(() => setShowDesktopLyrics((prev) => !prev), []);

  const openSettings = useCallback(
    (tab?: SettingsTab | LegacySettingsTab) => {
      if (tab) setSettingsTab(tab);
      setIsSettingsOpen(true);
    },
    [setSettingsTab],
  );

  // `requestOpenSettings(tab)` from components that have no route to this hook.
  useWindowEvent(OPEN_SETTINGS_EVENT, ({ detail: tab }) => openSettings(tab));

  return {
    // Visibility states & setters
    isSaveQueueModalOpen,
    setIsSaveQueueModalOpen,
    isAddStationModalOpen,
    setIsAddStationModalOpen,
    isSettingsOpen,
    setIsSettingsOpen,
    isExportOpen,
    setIsExportOpen,
    settingsTab,
    setSettingsTab,
    showDownloadHub,
    setShowDownloadHub,
    isQuickLoadOpen,
    setIsQuickLoadOpen,
    onboardingCompleted,
    isOnboardingOpen,
    setIsOnboardingOpen,
    completeOnboarding,
    isRecapModalOpen,
    setIsRecapModalOpen,
    isKeyBpmModalOpen,
    setIsKeyBpmModalOpen,
    isAnalysisModalOpen,
    setIsAnalysisModalOpen,
    isStemStudioOpen,
    setIsStemStudioOpen,
    activeStemProjectId,
    isCreateStemProjectOpen,
    setIsCreateStemProjectOpen,
    createStemProjectTrack,
    setCreateStemProjectTrack,
    isAudioPathModalOpen,
    setIsAudioPathModalOpen,
    isLoFiModalOpen,
    setIsLoFiModalOpen,
    isHealthCheckModalOpen,
    setIsHealthCheckModalOpen,
    isQueueOpen,
    setIsQueueOpen,
    isDuplicateFinderOpen,
    setIsDuplicateFinderOpen,
    isFileRenamerOpen,
    setIsFileRenamerOpen,
    isShortcutsModalOpen,
    setIsShortcutsModalOpen,
    isSoundscapeOpen,
    setIsSoundscapeOpen,
    isHarmonicSuggesterOpen,
    setIsHarmonicSuggesterOpen,
    isAutoEqOpen,
    setIsAutoEqOpen,
    isParametricEqOpen,
    setIsParametricEqOpen,
    isDynamicsStudioOpen,
    setIsDynamicsStudioOpen,
    tagEditorTrack,
    setTagEditorTrack,
    statsModalTrack,
    setStatsModalTrack,
    isLoopEditorOpen,
    setIsLoopEditorOpen,
    isPracticeModeOpen,
    setIsPracticeModeOpen,
    showPlaylistModal,
    setShowPlaylistModal,
    trackToAddToPlaylist,
    setTrackToAddToPlaylist,
    coverPickerState,
    isCommandPaletteOpen,
    setIsCommandPaletteOpen,
    isCueModalOpen,
    setIsCueModalOpen,
    isBookmarksModalOpen,
    setIsBookmarksModalOpen,
    isSleepTimerOpen,
    setIsSleepTimerOpen,
    showDesktopLyrics,
    setShowDesktopLyrics,

    // Action helpers
    closeTrackStats,
    openAddToPlaylist,
    closeAddToPlaylist,
    handleOpenCoverPicker,
    closeCoverPicker,
    openCreateStemProject,
    openStemProject,
    toggleDesktopLyrics,
    openSettings,
  };
}
