import type { AppTab } from '../../types/navigation';
import React, { Suspense } from 'react';
import { cn } from '../../utils/cn';
import type { Language } from '../../i18n';
import type { PlayerViewProps } from '../../views/player/PlayerView';
import type { LibraryViewProps } from '../../views/library/LibraryView';
import type { DspStudioViewProps } from '../../views/dsp/DspStudioView';
import type { PlaylistsViewProps } from '../../views/playlists/PlaylistsView';
import type { SearchViewProps } from '../../views/search/SearchView';
import type { RadioStation } from '../../utils/radioStation.ts';
import type { StatsDashboardViewProps } from '../../views/stats/StatsDashboardView';
import type { DownloadsViewProps } from '../../views/downloads/DownloadsView';
import { ViewLoadingSkeleton } from './ViewLoadingSkeleton';

const PlayerView = React.lazy(() => import('../../views/player/PlayerView').then((m) => ({ default: m.PlayerView })));
const LibraryView = React.lazy(() => import('../../views/library/LibraryView').then((m) => ({ default: m.LibraryView })));
const DspStudioView = React.lazy(() => import('../../views/dsp/DspStudioView').then((m) => ({ default: m.DspStudioView })));
const PlaylistsView = React.lazy(() => import('../../views/playlists/PlaylistsView').then((m) => ({ default: m.PlaylistsView })));
const SearchView = React.lazy(() => import('../../views/search/SearchView').then((m) => ({ default: m.SearchView })));
const StemProjectsLibraryView = React.lazy(() => import('../../views/stems/StemProjectsLibraryView').then((m) => ({ default: m.StemProjectsLibraryView })));
const RadioView = React.lazy(() => import('../../views/playlists/RadioView').then((m) => ({ default: m.RadioView })));
const StatsDashboardView = React.lazy(() => import('../../views/stats/StatsDashboardView').then((m) => ({ default: m.StatsDashboardView })));
const DownloadsView = React.lazy(() => import('../../views/downloads/DownloadsView').then((m) => ({ default: m.DownloadsView })));

export interface StemProjectsRouterProps {
  currentLang: Language;
  onOpenProject: (pid: number) => void;
  onOpenCreateProject: () => void;
}

export interface RadioRouterProps {
  currentLang: Language;
  currentStation: RadioStation | null;
  isPlaying: boolean;
  liveStreamTitle?: string | null;
  liveStreamCoverUrl?: string | null;
  customStations: RadioStation[];
  onPlayStation: (station: RadioStation) => void;
  onStop: () => void;
  onOpenAddModal: () => void;
  onDeleteCustomStation: (id: string) => void;
}

export interface MainContentRouterProps {
  mainContentRef: React.RefObject<HTMLElement | null>;
  activeTab: AppTab;
  isPlayerScrolledDown: boolean;
  /** Whether the bottom playback dock is currently rendered over `<main>`. */
  isDockVisible?: boolean;
  layoutMaxWidth: string;
  playerProps: PlayerViewProps;
  libraryProps: LibraryViewProps;
  dspProps: DspStudioViewProps;
  playlistsProps: PlaylistsViewProps;
  searchProps?: SearchViewProps;
  stemProjectsProps: StemProjectsRouterProps;
  radioProps: RadioRouterProps;
  statsProps?: StatsDashboardViewProps;
  downloadsProps?: DownloadsViewProps;
}

export const MainContentRouter: React.FC<MainContentRouterProps> = React.memo(({
  mainContentRef,
  activeTab,
  isPlayerScrolledDown,
  isDockVisible,
  layoutMaxWidth,
  playerProps,
  libraryProps,
  dspProps,
  playlistsProps,
  searchProps,
  stemProjectsProps,
  radioProps,
  statsProps,
  downloadsProps,
}) => {
  const loc = playerProps?.loc ?? libraryProps?.loc ?? dspProps?.loc ?? playlistsProps?.loc;
  const fallback = (
    <ViewLoadingSkeleton
      tab={activeTab}
      layoutMaxWidth={layoutMaxWidth}
      loc={loc}
      visualMode={playerProps?.nowPlayingVisualMode}
      showLyrics={playerProps?.playerTab === 'lyrics'}
      librarySubView={libraryProps?.librarySubView}
      albumViewMode={libraryProps?.albumViewMode}
      albumGridSize={libraryProps?.albumGridSize}
      hasSelectedAlbumDetail={Boolean(libraryProps?.selectedAlbumDetail)}
      hasSelectedPlaylist={Boolean(playlistsProps?.selectedPlaylist)}
    />
  );

  const dockVisible = isDockVisible ?? (activeTab !== 'player' || isPlayerScrolledDown);

  return (
    <main
      ref={mainContentRef}
      data-dock-visible={dockVisible ? 'true' : undefined}
      // Reserves clearance for the BottomPlaybackDock (`--dock-height`) when visible.
      className={cn('min-h-0 flex-1 overflow-y-auto will-change-scroll', dockVisible && 'pb-above-dock-3')}
    >
      {/* Tab 1: Player View */}
      {activeTab === 'player' && (
        <Suspense key="player" fallback={fallback}>
          <PlayerView {...playerProps} />
        </Suspense>
      )}

      {/* Tabs 2–7 share a unified container aligned to layoutMaxWidth */}
      {activeTab !== 'player' && (
        <div className="mx-auto w-full px-1 py-2 sm:px-2" style={{ maxWidth: layoutMaxWidth }}>
          <Suspense key={activeTab} fallback={fallback}>
            {activeTab === 'library' && <LibraryView {...libraryProps} />}
            {activeTab === 'dsp' && <DspStudioView {...dspProps} />}
            {activeTab === 'playlists' && <PlaylistsView {...playlistsProps} />}
            {activeTab === 'search' && (
              <SearchView
                {...(searchProps ?? { loc })}
              />
            )}
            {activeTab === 'stem-projects' && (
              <StemProjectsLibraryView
                currentLang={stemProjectsProps.currentLang}
                onOpenProject={stemProjectsProps.onOpenProject}
                onOpenCreateProject={stemProjectsProps.onOpenCreateProject}
              />
            )}
            {activeTab === 'radio' && <RadioView {...radioProps} />}
            {activeTab === 'stats' && statsProps && <StatsDashboardView {...statsProps} />}
            {activeTab === 'downloads' && downloadsProps && <DownloadsView {...downloadsProps} />}
          </Suspense>
        </div>
      )}
    </main>
  );
});
