import React from 'react';
import { useGlide } from '../../hooks/useGlide';
import { useNavTabs } from '../../hooks/useNavTabs';
import { cn } from '../../utils/cn';
import { Badge } from '../ui';
import { navTabs, type NavTab } from './navTabs';
import type { Translations } from '../../i18n';
import type { MainTabType } from '../../types/navigation';

export interface AppNavbarProps {
  activeTab: MainTabType;
  onSelectTab: (tab: MainTabType) => void;
  trackCount: number;
  playlistCount: number;
  loc: Translations;
  /** The pill that holds the tabs, measured by the header to decide how much detail fits. */
  tabsRef?: React.Ref<HTMLDivElement>;
}

const navPill = 'relative flex min-w-0 items-center gap-0.5 rounded-2xl bg-black/40 p-1';

/** Main navigation. What it leaves out in a narrow window comes from `data-trim` on `AppHeader`. */
export const AppNavbar: React.FC<AppNavbarProps> = ({
  activeTab,
  onSelectTab,
  trackCount,
  playlistCount,
  loc,
  tabsRef,
}) => {
  const { hiddenTabs } = useNavTabs();
  const marker = useGlide(activeTab);
  const counts: Partial<Record<MainTabType, number>> = { library: trackCount, playlists: playlistCount };
  // The open view stays listed even when hidden, so the bar still says where the user is.
  const tabs = navTabs(loc).filter((tab) => !hiddenTabs.has(tab.id) || tab.id === activeTab);
  const listen = tabs.filter((tab) => tab.group === 'listen');
  const studio = tabs.filter((tab) => tab.group === 'studio');
  const search = tabs.find((tab) => tab.group === 'search');

  const renderTab = (tab: NavTab) => {
    const count = counts[tab.id];
    const isActive = activeTab === tab.id;
    return (
      <button
        key={tab.id}
        onClick={() => onSelectTab(tab.id)}
        aria-current={isActive ? 'page' : undefined}
        data-stationary
        className="relative z-1 isolate flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-ui font-semibold whitespace-nowrap text-fg-secondary hover:bg-tint hover:text-fg aria-[current=page]:z-0 aria-[current=page]:text-white"
        title={tab.title}
      >
        {isActive && <span ref={marker} aria-hidden="true" className="absolute inset-0 -z-1 rounded-[inherit] bg-place" />}
        <span className={cn('flex shrink-0', !isActive && tab.group !== 'search' && 'group-data-[trim~=icons]/bar:hidden')}>
          {tab.icon}
        </span>
        <span
          className={cn(
            tab.group === 'search' && 'group-data-[trim~=search]/bar:sr-only',
            tab.group !== 'search' && (isActive ? 'group-data-[trim~=current]/bar:sr-only' : 'group-data-[trim~=labels]/bar:sr-only'),
          )}
        >
          {tab.label}
        </span>
        {count !== undefined && (
          <Badge size="xs" mono className="bg-black/40 text-fg group-data-[trim~=counts]/bar:hidden">
            {count}
          </Badge>
        )}
      </button>
    );
  };

  return (
    <nav aria-label={loc.nav.mainNavLabel} className="flex min-w-0 flex-1 items-center gap-2">
      <div ref={tabsRef} className={cn(navPill, 'scrollbar-none overflow-x-auto')}>
        {listen.map(renderTab)}
        {studio.length > 0 && <span aria-hidden="true" className="mx-1 h-4.5 w-px shrink-0 bg-line-accent" />}
        {studio.map(renderTab)}
      </div>
      {/* The whole pill goes away with its tab, so a hidden view leaves no empty background. */}
      {search && (
        <div data-testid="nav-search" className={cn(navPill, 'ml-auto shrink-0')}>
          {renderTab(search)}
        </div>
      )}
    </nav>
  );
};
