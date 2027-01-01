import React, { Suspense } from 'react';
import { usePreferencesState, useShellState } from '../../contexts/appContexts';
import { isMainTab, type MainTabType } from '../../types/navigation';
import { cn } from '../../utils/cn';
import { useIsDockVisible } from './useIsDockVisible';
import { ViewLoadingSkeleton } from './ViewLoadingSkeleton';

const VIEWS: Record<MainTabType, React.LazyExoticComponent<React.FC>> = {
  player: React.lazy(() => import('./viewHosts/PlayerViewHost').then((m) => ({ default: m.PlayerViewHost }))),
  library: React.lazy(() => import('./viewHosts/LibraryViewHost').then((m) => ({ default: m.LibraryViewHost }))),
  dsp: React.lazy(() => import('./viewHosts/DspStudioViewHost').then((m) => ({ default: m.DspStudioViewHost }))),
  playlists: React.lazy(() => import('./viewHosts/PlaylistsViewHost').then((m) => ({ default: m.PlaylistsViewHost }))),
  search: React.lazy(() => import('./viewHosts/SearchViewHost').then((m) => ({ default: m.SearchViewHost }))),
  'stem-projects': React.lazy(() =>
    import('./viewHosts/StemProjectsViewHost').then((m) => ({ default: m.StemProjectsViewHost })),
  ),
  radio: React.lazy(() => import('./viewHosts/RadioViewHost').then((m) => ({ default: m.RadioViewHost }))),
  stats: React.lazy(() => import('./viewHosts/StatsViewHost').then((m) => ({ default: m.StatsViewHost }))),
  downloads: React.lazy(() => import('./viewHosts/DownloadsViewHost').then((m) => ({ default: m.DownloadsViewHost }))),
};

/** Takes no props: only the open view follows the player, not the frame around it. */
const ActiveView = React.memo(function ActiveView() {
  const { activeTab } = useShellState();
  const { layoutMaxWidth } = usePreferencesState();
  // Tabs that redirect to Settings are replaced with `player` right away (`useShellDomain`).
  const tab = isMainTab(activeTab) ? activeTab : 'player';
  const View = VIEWS[tab];
  const view = (
    <Suspense key={tab} fallback={<ViewLoadingSkeleton tab={tab} />}>
      <View />
    </Suspense>
  );

  if (tab === 'player') return view;
  return (
    <div className="mx-auto w-full" style={{ maxWidth: layoutMaxWidth }}>
      {view}
    </div>
  );
});

/** The scrolling main area with the open view. */
export function MainContentRouter() {
  const { mainContentRef } = useShellState();
  const dockVisible = useIsDockVisible();

  return (
    <main
      ref={mainContentRef}
      data-dock-visible={dockVisible ? 'true' : undefined}
      // `scroll`, not `auto`: pages then share one width, also when nothing scrolls. WebKitGTK ignores `scrollbar-gutter`.
      // Reserves clearance for the BottomPlaybackDock (`--dock-height`) when visible.
      className={cn('min-h-0 flex-1 overflow-y-scroll will-change-scroll', dockVisible && 'pb-above-dock-3')}
    >
      <ActiveView />
    </main>
  );
}
