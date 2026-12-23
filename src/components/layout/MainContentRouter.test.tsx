import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import { MainContentRouter, type MainContentRouterProps } from './MainContentRouter';

// Mock child views
vi.mock('../../views/player/PlayerView', () => ({
  PlayerView: () => <div data-testid="player-view">Player View</div>,
}));
vi.mock('../../views/library/LibraryView', () => ({
  LibraryView: () => <div data-testid="library-view">Library View</div>,
}));
vi.mock('../../views/dsp/DspStudioView', () => ({
  DspStudioView: () => <div data-testid="dsp-view">DSP View</div>,
}));
vi.mock('../../views/playlists/PlaylistsView', () => ({
  PlaylistsView: () => <div data-testid="playlists-view">Playlists View</div>,
}));
vi.mock('../../views/search/SearchView', () => ({
  SearchView: () => <div data-testid="search-view">Search View</div>,
}));
vi.mock('../../views/stems/StemProjectsLibraryView', () => ({
  StemProjectsLibraryView: () => <div data-testid="stem-projects-view">Stem Projects View</div>,
}));
vi.mock('../../views/playlists/RadioView', () => ({
  RadioView: () => <div data-testid="radio-view">Radio View</div>,
}));
vi.mock('../../views/stats/StatsDashboardView', () => ({
  StatsDashboardView: () => <div data-testid="stats-view">Stats View</div>,
}));

describe('MainContentRouter component', () => {
  const dummyProps: MainContentRouterProps = {
    mainContentRef: React.createRef<HTMLElement>(),
    activeTab: 'player',
    isPlayerScrolledDown: false,
    layoutMaxWidth: '1200px',
    playerProps: {} as any,
    libraryProps: {} as any,
    dspProps: {} as any,
    playlistsProps: {} as any,
    stemProjectsProps: {
      currentLang: 'en',
      onOpenProject: vi.fn(),
      onOpenCreateProject: vi.fn(),
    },
    radioProps: {
      currentLang: 'en',
      currentStation: null,
      isPlaying: false,
      customStations: [],
      onPlayStation: vi.fn(),
      onStop: vi.fn(),
      onOpenAddModal: vi.fn(),
      onDeleteCustomStation: vi.fn(),
    },
    statsProps: {
      tracks: [],
      albums: [],
      currentLang: 'en',
      onPlayTrack: vi.fn(),
      onOpenStatsModal: vi.fn(),
    },
  };

  afterEach(() => {
    cleanup();
  });

  it('shows Now Playing loading skeleton before PlayerView resolves', async () => {
    render(<MainContentRouter {...dummyProps} activeTab="player" />);
    expect(screen.getByRole('status', { name: 'Loading Now Playing…' })).toBeTruthy();
    expect(await screen.findByTestId('player-view')).toBeTruthy();
    expect(screen.queryByTestId('library-view')).toBeNull();
  });

  it('shows Library loading skeleton before LibraryView resolves', async () => {
    render(<MainContentRouter {...dummyProps} activeTab="library" />);
    expect(screen.getByRole('status', { name: 'Loading Library…' })).toBeTruthy();
    expect(await screen.findByTestId('library-view')).toBeTruthy();
    expect(screen.queryByTestId('player-view')).toBeNull();
  });

  it('marks <main> with data-dock-visible only when the bottom dock is visible', () => {
    const { rerender } = render(<MainContentRouter {...dummyProps} activeTab="player" isDockVisible={false} />);
    expect(screen.getByRole('main').getAttribute('data-dock-visible')).toBeNull();

    rerender(<MainContentRouter {...dummyProps} activeTab="player" isPlayerScrolledDown isDockVisible />);
    expect(screen.getByRole('main').getAttribute('data-dock-visible')).toBe('true');

    rerender(<MainContentRouter {...dummyProps} activeTab="library" isDockVisible={false} />);
    expect(screen.getByRole('main').getAttribute('data-dock-visible')).toBeNull();
  });
});
