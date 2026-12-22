import React from 'react';
import { BarChart3, Download, ListPlus, Music, Play, Radio, Search, Sliders, SlidersHorizontal } from '../ui/icons';
import type { Translations } from '../../i18n';
import type { MainTabType } from '../../types/navigation';

/** `listen` and `studio` share the tab pill, split by a divider; `search` has a pill of its own. */
export type NavTabGroup = 'listen' | 'studio' | 'search';

export interface NavTab {
  id: MainTabType;
  group: NavTabGroup;
  label: string;
  icon: React.ReactNode;
  title: string;
}

/** The main views in navigation order, shared by the navigation bar and its settings. */
export function navTabs(loc: Translations): NavTab[] {
  return [
    { id: 'player', group: 'listen', label: loc.nav.nowPlaying, icon: <Play size={14} />, title: loc.nav.nowPlaying },
    { id: 'library', group: 'listen', label: loc.nav.library, icon: <Music size={14} />, title: loc.nav.library },
    { id: 'playlists', group: 'listen', label: loc.nav.playlists, icon: <ListPlus size={14} />, title: loc.nav.playlists },
    { id: 'radio', group: 'listen', label: loc.nav.radio, icon: <Radio size={14} />, title: loc.nav.radio },
    { id: 'stem-projects', group: 'studio', label: loc.nav.stemProjects, icon: <Sliders size={14} />, title: loc.nav.stemProjectsTitle },
    { id: 'dsp', group: 'studio', label: loc.nav.dsp, icon: <SlidersHorizontal size={14} />, title: loc.nav.dsp },
    { id: 'downloads', group: 'studio', label: loc.nav.downloads, icon: <Download size={14} />, title: loc.nav.downloadsTitle },
    { id: 'stats', group: 'studio', label: loc.nav.stats, icon: <BarChart3 size={14} />, title: loc.nav.stats },
    { id: 'search', group: 'search', label: loc.nav.search, icon: <Search size={14} />, title: loc.nav.searchTitle },
  ];
}
