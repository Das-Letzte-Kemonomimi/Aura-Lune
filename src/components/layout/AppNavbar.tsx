import React from 'react';
import { useNavTabs } from '../../hooks/useNavTabs';
import { cn } from '../../utils/cn';
import { DETACHED_NAV_TAB, navTabs, type NavTab } from './navTabs';
import { type Language, type Translations } from '../../i18n';

export type { MainTabType } from '../../types/navigation';
import type { MainTabType } from '../../types/navigation';

export interface AppNavbarProps {
  activeTab: MainTabType;
  onSelectTab: (tab: MainTabType) => void;
  trackCount: number;
  playlistCount: number;
  language: Language;
  loc: Translations;
}

const navPill = 'flex min-w-0 gap-1 rounded-2xl border border-line bg-black/50 p-1';

export const AppNavbar: React.FC<AppNavbarProps> = ({
  activeTab,
  onSelectTab,
  trackCount,
  playlistCount,
  language: _language,
  loc,
}) => {
  const { hiddenTabs } = useNavTabs();
  const counts: Partial<Record<MainTabType, number>> = { library: trackCount, playlists: playlistCount };
  // The open view stays listed even when hidden, so the bar still says where the user is.
  const tabs = navTabs(loc).filter((tab) => !hiddenTabs.has(tab.id) || tab.id === activeTab);
  const grouped = tabs.filter((tab) => tab.id !== DETACHED_NAV_TAB);
  const detached = tabs.find((tab) => tab.id === DETACHED_NAV_TAB);

  const renderTab = (tab: NavTab, className?: string) => {
    const count = counts[tab.id];
    return (
      <button
        key={tab.id}
        onClick={() => onSelectTab(tab.id)}
        aria-current={activeTab === tab.id ? 'page' : undefined}
        className={cn(
          'flex min-w-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-ui font-semibold text-fg-secondary hover:text-fg aria-[current=page]:bg-accent-purple aria-[current=page]:text-on-accent aria-[current=page]:shadow-halo-sm aria-[current=page]:shadow-accent-purple/40 [&>svg]:shrink-0',
          className,
        )}
        title={tab.title}
      >
        {tab.icon}
        <span className="truncate max-nav:hidden">{tab.label}</span>
        {count !== undefined && (
          <span className="rounded-full bg-black/60 px-1.5 py-px font-mono text-xs font-bold tabular-nums text-fg ring-1 ring-white/15">{count}</span>
        )}
      </button>
    );
  };

  return (
    <nav aria-label={loc.nav.mainNavLabel} className="flex max-w-full min-w-0 flex-auto items-center gap-2">
      <div className={cn(navPill, 'overflow-x-auto scrollbar-none')}>{grouped.map((tab) => renderTab(tab))}</div>
      {/* The whole pill goes away with its tab, so a hidden view leaves no empty background. */}
      {detached && (
        <div data-testid="nav-detached" className={cn(navPill, 'ml-auto shrink-0 border-accent-cyan/35')}>
          {renderTab(detached, 'px-3.5 [&>svg]:text-accent-cyan aria-[current=page]:[&>svg]:text-on-accent')}
        </div>
      )}
    </nav>
  );
};
