import React from 'react';
import { BarChart3, Download, ListPlus, Music, Play, Radio, Search, Sliders, SlidersHorizontal } from '../ui/icons';
import type { Translations } from '../../i18n';
import type { MainTabType } from '../../types/navigation';

export interface NavTab {
  id: MainTabType;
  label: string;
  icon: React.ReactNode;
  title: string;
}

/** The view the navigation bar shows on its own, apart from the other tabs. */
export const DETACHED_NAV_TAB: MainTabType = 'search';

/** The main views in navigation order, shared by the navigation bar and its settings. */
export function navTabs(loc: Translations): NavTab[] {
  return [
    { id: 'player', label: loc.nav.nowPlaying, icon: <Play size={14} />, title: loc.nav.nowPlaying },
    { id: 'library', label: loc.nav.library, icon: <Music size={14} />, title: loc.nav.library },
    { id: 'playlists', label: loc.nav.playlists, icon: <ListPlus size={14} />, title: loc.nav.playlists },
    { id: 'stem-projects', label: loc.nav.stemProjects, icon: <Sliders size={14} />, title: loc.nav.stemProjectsTitle },
    { id: 'radio', label: loc.nav.radio, icon: <Radio size={14} />, title: loc.nav.radio },
    { id: 'dsp', label: loc.nav.dsp, icon: <SlidersHorizontal size={14} />, title: loc.nav.dsp },
    { id: 'stats', label: loc.nav.stats, icon: <BarChart3 size={14} />, title: loc.nav.stats },
    { id: 'downloads', label: loc.nav.downloads, icon: <Download size={14} />, title: loc.nav.downloadsTitle },
    { id: DETACHED_NAV_TAB, label: loc.nav.search, icon: <Search size={14} />, title: loc.nav.searchTitle },
  ];
}
