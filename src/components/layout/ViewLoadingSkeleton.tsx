import React from 'react';
import { isMainTab, type AppTab, type MainTabType, type NowPlayingVisualMode } from '../../types/navigation';
import { getTranslations, type Translations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import { PlayerViewSkeleton } from './skeletons/PlayerViewSkeleton';
import { LibraryViewSkeleton } from './skeletons/LibraryViewSkeleton';
import { PlaylistsViewSkeleton } from './skeletons/PlaylistsViewSkeleton';
import {
  DownloadsViewSkeleton,
  DspViewSkeleton,
  RadioViewSkeleton,
  SearchViewSkeleton,
  StatsViewSkeleton,
  StemProjectsViewSkeleton,
} from './skeletons/MediaViewsSkeleton';

export { LibraryContentSkeleton, type LibraryContentSkeletonProps } from './skeletons/LibraryViewSkeleton';
export { PlaylistTracksSkeleton } from './skeletons/PlaylistsViewSkeleton';
export { StemProjectsCardSkeleton } from './skeletons/MediaViewsSkeleton';

function resolveTabLabel(tab: MainTabType, loc: Translations): string {
  switch (tab) {
    case 'player':
      return loc.nav.nowPlaying;
    case 'library':
      return loc.nav.library;
    case 'playlists':
      return loc.nav.playlists;
    case 'search':
      return loc.nav.search;
    case 'stem-projects':
      return loc.nav.stemProjects;
    case 'radio':
      return loc.nav.radio;
    case 'dsp':
      return loc.nav.dsp;
    case 'stats':
      return loc.nav.stats;
    case 'downloads':
      return loc.nav.downloads;
  }
}

function resolveLoadingLabel(tab: MainTabType, loc?: Translations): string {
  const safeLoc = loc?.nav && loc?.common ? loc : getTranslations('en');
  const viewName = resolveTabLabel(tab, safeLoc);
  return fmt(safeLoc.common.loadingView, viewName);
}

export interface ViewLoadingSkeletonProps {
  tab: AppTab;
  layoutMaxWidth: string;
  loc?: Translations;
  visualMode?: NowPlayingVisualMode;
  showLyrics?: boolean;
  librarySubView?: 'tracks' | 'albums' | 'artists';
  albumViewMode?: 'grid' | 'list';
  albumGridSize?: 'compact' | 'medium' | 'large';
  hasSelectedAlbumDetail?: boolean;
  hasSelectedPlaylist?: boolean;
}

/**
 * Tailored shimmer skeleton rendered while a lazy-loaded view chunk mounts and
 * renders in the background. Adapts to both the active tab and its active sub-view.
 */
export const ViewLoadingSkeleton: React.FC<ViewLoadingSkeletonProps> = ({
  tab,
  layoutMaxWidth,
  loc,
  visualMode,
  showLyrics,
  librarySubView,
  albumViewMode,
  albumGridSize,
  hasSelectedAlbumDetail,
  hasSelectedPlaylist,
}) => {
  const mainTab: MainTabType = isMainTab(tab) ? tab : 'player';
  const loadingLabel = resolveLoadingLabel(mainTab, loc);

  switch (mainTab) {
    case 'player':
      return (
        <PlayerViewSkeleton
          loadingLabel={loadingLabel}
          layoutMaxWidth={layoutMaxWidth}
          visualMode={visualMode}
          showLyrics={showLyrics}
        />
      );
    case 'library':
      return (
        <LibraryViewSkeleton
          loadingLabel={loadingLabel}
          librarySubView={librarySubView}
          albumViewMode={albumViewMode}
          albumGridSize={albumGridSize}
          hasSelectedAlbumDetail={hasSelectedAlbumDetail}
        />
      );
    case 'playlists':
      return (
        <PlaylistsViewSkeleton
          loadingLabel={loadingLabel}
          hasSelectedPlaylist={hasSelectedPlaylist}
        />
      );
    case 'search':
      return <SearchViewSkeleton loadingLabel={loadingLabel} />;
    case 'stem-projects':
      return <StemProjectsViewSkeleton loadingLabel={loadingLabel} />;
    case 'radio':
      return <RadioViewSkeleton loadingLabel={loadingLabel} />;
    case 'dsp':
      return <DspViewSkeleton loadingLabel={loadingLabel} />;
    case 'stats':
      return <StatsViewSkeleton loadingLabel={loadingLabel} />;
    case 'downloads':
      return <DownloadsViewSkeleton loadingLabel={loadingLabel} />;
  }
};
