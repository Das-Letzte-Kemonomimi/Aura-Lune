import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { TestAppContexts, type AppContextValues } from '../../test/appContexts';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import { MainContentRouter } from './MainContentRouter';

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

const router = (values: AppContextValues) => (
  <TestAppContexts {...values}>
    <MainContentRouter />
  </TestAppContexts>
);

describe('MainContentRouter component', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows Now Playing loading skeleton before PlayerView resolves', async () => {
    render(router({ shell: { activeTab: 'player' } }));
    expect(screen.getByRole('status', { name: 'Loading Now Playing…' })).toBeTruthy();
    expect(await screen.findByTestId('player-view')).toBeTruthy();
    expect(screen.queryByTestId('library-view')).toBeNull();
  });

  it('shows Library loading skeleton before LibraryView resolves', async () => {
    render(router({ shell: { activeTab: 'library' } }));
    expect(screen.getByRole('status', { name: 'Loading Library…' })).toBeTruthy();
    expect(await screen.findByTestId('library-view')).toBeTruthy();
    expect(screen.queryByTestId('player-view')).toBeNull();
  });

  it('marks <main> with data-dock-visible only when the bottom dock is visible', () => {
    const playing = { status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Playing' as const } };
    const { rerender } = render(router({ shell: { activeTab: 'player' }, playback: playing }));
    expect(screen.getByRole('main').getAttribute('data-dock-visible')).toBeNull();

    rerender(router({ shell: { activeTab: 'player', isPlayerScrolledDown: true }, playback: playing }));
    expect(screen.getByRole('main').getAttribute('data-dock-visible')).toBe('true');

    rerender(router({ shell: { activeTab: 'library' } }));
    expect(screen.getByRole('main').getAttribute('data-dock-visible')).toBeNull();
  });
});
