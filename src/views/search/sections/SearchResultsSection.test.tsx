import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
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

function renderResults(items: CatalogItem[]) {
  const handlers = {
    onPlayTrack: vi.fn(),
    onPlaySingle: vi.fn(),
    onQueueItems: vi.fn(),
    onOpenCollection: vi.fn(),
  };
  render(
    <SearchResultsSection
      loc={loc}
      results={{ provider_id: 'youtube', query: 'q', items }}
      isLoading={false}
      {...handlers}
    />,
  );
  return handlers;
}

describe('SearchResultsSection', () => {
  afterEach(cleanup);

  it('gives songs, playlists, albums and artists their own sections, in that order', () => {
    renderResults([item('artist', 'Ado'), item('album', 'Kyogen'), item('playlist', 'Mix'), SONGS[0]]);

    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      loc.searchView.songsSection,
      loc.searchView.filterPlaylists,
      loc.searchView.filterAlbums,
      loc.searchView.filterArtists,
    ]);
  });

  it('opens a playlist from its card', () => {
    const playlist = item('playlist', 'Mix');
    const { onOpenCollection, onPlaySingle } = renderResults([playlist]);

    fireEvent.click(screen.getByRole('button', { name: 'Mix' }));

    expect(onOpenCollection).toHaveBeenCalledWith(playlist);
    expect(onPlaySingle).not.toHaveBeenCalled();
  });

  it('shows a preview of the songs until asked for all of them', () => {
    const { onPlayTrack } = renderResults([...SONGS, item('playlist', 'Mix')]);
    expect(screen.queryByText('Song 7')).toBeNull();

    // The preview still queues every song.
    fireEvent.click(screen.getByRole('button', { name: 'Play: Song 2' }));
    expect(onPlayTrack).toHaveBeenCalledWith(SONGS, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Show all (8)' }));
    expect(screen.getByText('Song 8')).toBeTruthy();
  });

  it('lists every song when there is nothing else to show', () => {
    renderResults(SONGS);

    expect(screen.getByText('Song 8')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show all (8)' })).toBeNull();
  });

  it('queues a song without playing it', () => {
    const { onQueueItems, onPlayTrack } = renderResults([SONGS[0]]);

    fireEvent.click(screen.getByRole('button', { name: loc.searchView.addToQueue }));

    expect(onQueueItems).toHaveBeenCalledWith([SONGS[0]], 'append');
    expect(onPlayTrack).not.toHaveBeenCalled();
  });
});
