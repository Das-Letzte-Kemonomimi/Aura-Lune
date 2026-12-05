import React from 'react';
import { useNavTabs } from '../../hooks/useNavTabs';
import { navTabs } from './navTabs';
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

  return (
    <nav aria-label={loc.nav.mainNavLabel} className="flex max-w-full min-w-0 flex-wrap gap-1 rounded-2xl border border-line bg-black/50 p-1">
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        const count = counts[tab.id];
        return (
          <button
            key={tab.id}
            onClick={() => onSelectTab(tab.id)}
            aria-current={isActive ? 'page' : undefined}
            className="flex min-w-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-ui font-semibold text-fg-secondary hover:text-fg aria-[current=page]:bg-accent-purple aria-[current=page]:text-on-accent aria-[current=page]:shadow-halo-sm aria-[current=page]:shadow-accent-purple/40 [&>svg]:shrink-0"
            title={tab.title}
          >
            {tab.icon}
            <span className="truncate max-nav:hidden">{tab.label}</span>
            {count !== undefined && (
              <span className="rounded-full bg-black/60 px-1.5 py-px font-mono text-xs font-bold tabular-nums text-fg ring-1 ring-white/15">{count}</span>
            )}
          </button>
        );
      })}
    </nav>
  );
};
