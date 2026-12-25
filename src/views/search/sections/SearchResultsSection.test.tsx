import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import type { SearchFilterKind } from '../../../hooks/useSearchIntegrations';
import type { CatalogItem, CatalogItemKind } from '../../../types/integrations';
import { SearchResultsSection } from './SearchResultsSection';

const loc = getTranslations('en');

function item(kind: CatalogItemKind, title: string): CatalogItem {
  return {
    id: title,
    provider_id: 'youtube',
    kind,
    title,
    subtitle: null,
    album: null,
    duration_ms: null,
    cover_url: null,
    explicit: false,
    browse_params: null,
  };
}

const SONGS = Array.from({ length: 8 }, (_, idx) => item('track', `Song ${idx + 1}`));

function renderResults(
  items: CatalogItem[],
  options: { filterKind?: SearchFilterKind; startingItemId?: string } = {},
) {
  const handlers = {
    onPlayTrack: vi.fn(),
    onPlaySingle: vi.fn(),
    onQueueItems: vi.fn(),
    onOpenCollection: vi.fn(),
    onShowAll: vi.fn(),
  };
  render(
    <SearchResultsSection
      loc={loc}
      results={{ provider_id: 'youtube', query: 'q', items }}
      filterKind={options.filterKind ?? 'all'}
      startingItemId={options.startingItemId}
      isLoading={false}
      {...handlers}
    />,
  );
  return handlers;
}

describe('SearchResultsSection', () => {
  afterEach(cleanup);

  it('leads with the top result, then songs, playlists, albums and artists', () => {
    renderResults([item('artist', 'Ado'), item('album', 'Kyogen'), item('playlist', 'Mix'), SONGS[0]]);

    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      loc.searchView.topResultTitle,
      loc.searchView.songsSection,
      loc.searchView.filterPlaylists,
      loc.searchView.filterAlbums,
      loc.searchView.filterArtists,
    ]);
  });

  it('opens a top result that is not a song', () => {
    const album = item('album', 'Kyogen');
    const { onOpenCollection, onPlayTrack } = renderResults([album, SONGS[0]]);

    fireEvent.click(screen.getByRole('button', { name: 'Top result: Kyogen' }));

    expect(onOpenCollection).toHaveBeenCalledWith(album);
    expect(onPlayTrack).not.toHaveBeenCalled();
  });

  it('plays a top result song as part of the song list', () => {
    const { onPlayTrack } = renderResults([...SONGS, item('playlist', 'Mix')]);

    fireEvent.click(screen.getByRole('button', { name: 'Top result: Song 1' }));

    expect(onPlayTrack).toHaveBeenCalledWith(SONGS, 0);
  });

  it('opens a playlist from its card', () => {
    const playlist = item('playlist', 'Mix');
    const { onOpenCollection, onPlaySingle } = renderResults([playlist]);

    fireEvent.click(screen.getByRole('button', { name: 'Mix' }));

    expect(onOpenCollection).toHaveBeenCalledWith(playlist);
    expect(onPlaySingle).not.toHaveBeenCalled();
  });

  it('shows a preview of the songs and asks for all of them on request', () => {
    const { onPlayTrack, onShowAll } = renderResults([...SONGS, item('playlist', 'Mix')]);
    expect(screen.queryByText('Song 6')).toBeNull();

    // The preview still queues every song.
    fireEvent.click(screen.getByRole('button', { name: 'Play: Song 2' }));
    expect(onPlayTrack).toHaveBeenCalledWith(SONGS, 1);

    // Songs come before the playlists, and so does their button.
    fireEvent.click(screen.getAllByRole('button', { name: loc.searchView.showAll })[0]);
    expect(onShowAll).toHaveBeenCalledWith('track');
  });

  it('lists every song when there is nothing else to show', () => {
    renderResults(SONGS);

    expect(screen.getByText('Song 8')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: loc.searchView.topResultTitle })).toBeNull();
  });

  it('shows everything of a kind under its filter', () => {
    renderResults([...SONGS, item('playlist', 'Mix')], { filterKind: 'track' });

    expect(screen.getByText('Song 8')).toBeTruthy();
    expect(screen.queryByRole('button', { name: loc.searchView.showAll })).toBeNull();
  });

  it('marks the song whose stream is being prepared', () => {
    renderResults(SONGS, { startingItemId: 'Song 3' });

    expect(screen.getByRole('status', { name: loc.searchView.preparingPlayback })).toBeTruthy();
  });

  it('queues a song without playing it', () => {
    const { onQueueItems, onPlayTrack } = renderResults([SONGS[0]]);

    fireEvent.click(screen.getByRole('button', { name: loc.searchView.addToQueue }));

    expect(onQueueItems).toHaveBeenCalledWith([SONGS[0]], 'append');
    expect(onPlayTrack).not.toHaveBeenCalled();
  });
});
