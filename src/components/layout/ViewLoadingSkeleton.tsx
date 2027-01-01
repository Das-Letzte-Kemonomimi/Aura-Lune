import type React from 'react';
import { useLibraryState, usePreferencesState, useShellState } from '../../contexts/appContexts';
import type { MainTabType } from '../../types/navigation';
import { fmt } from '../../utils/fmt';
import { navTabs } from './navTabs';
import { LibraryViewSkeleton } from './skeletons/LibraryViewSkeleton';
import {
  DownloadsViewSkeleton,
  DspViewSkeleton,
  RadioViewSkeleton,
  SearchViewSkeleton,
  StatsViewSkeleton,
  StemProjectsViewSkeleton,
} from './skeletons/MediaViewsSkeleton';
import { PlayerViewSkeleton } from './skeletons/PlayerViewSkeleton';
import { PlaylistsViewSkeleton } from './skeletons/PlaylistsViewSkeleton';

/** The views that always have the same outline. */
const FIXED_SKELETONS: Record<Exclude<MainTabType, 'player' | 'library' | 'playlists'>, React.FC<{ label: string }>> = {
  search: SearchViewSkeleton,
  'stem-projects': StemProjectsViewSkeleton,
  radio: RadioViewSkeleton,
  dsp: DspViewSkeleton,
  stats: StatsViewSkeleton,
  downloads: DownloadsViewSkeleton,
};

/** The outline of a view while its code loads, shaped like what the listener left there. */
export function ViewLoadingSkeleton({ tab }: { tab: MainTabType }) {
  const { layoutMaxWidth, loc, nowPlayingVisualMode } = usePreferencesState();
  const { playerTab } = useShellState();
  const library = useLibraryState();
  const label = fmt(loc.common.loadingView, navTabs(loc).find(({ id }) => id === tab)?.label ?? '');

  if (tab === 'player') {
    return (
      <PlayerViewSkeleton
        label={label}
        layoutMaxWidth={layoutMaxWidth}
        visualMode={nowPlayingVisualMode}
        showLyrics={playerTab === 'lyrics'}
      />
    );
  }
  if (tab === 'library') {
    return (
      <LibraryViewSkeleton
        label={label}
        subView={library.librarySubView}
        albumViewMode={library.albumViewMode}
        albumGridSize={library.albumGridSize}
        hasSelectedAlbumDetail={Boolean(library.selectedAlbumDetail)}
      />
    );
  }
  if (tab === 'playlists') {
    return <PlaylistsViewSkeleton label={label} hasSelectedPlaylist={Boolean(library.selectedPlaylist)} />;
  }
  const FixedSkeleton = FIXED_SKELETONS[tab];
  return <FixedSkeleton label={label} />;
}
