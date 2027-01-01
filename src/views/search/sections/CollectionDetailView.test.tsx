import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import type { CatalogItem, CollectionDetail } from '../../../types/integrations';
import { buildProviderTrackUri } from '../../../utils/providerUri';
import { CollectionDetailView } from './CollectionDetailView';

const loc = getTranslations('en');
const copy = loc.searchView;

function track(title: string, extra: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id: title,
    provider_id: 'youtube',
    kind: 'track',
    title,
    subtitle: 'Artist',
    album: null,
    duration_ms: 180_000,
    cover_url: null,
    explicit: false,
    browse_params: null,
    ...extra,
  };
}

const TRACKS = [track('First'), track('Second')];

function renderCollection(extra: Partial<CollectionDetail> = {}, currentPlayingUri?: string) {
  const handlers = {
    onBack: vi.fn(),
    onPlayTracks: vi.fn(),
    onQueueTracks: vi.fn(),
    onPlaylistChanged: vi.fn(),
    onPlaylistDeleted: vi.fn(),
    onDownload: vi.fn(),
    showMessage: vi.fn(),
  };
  render(
    <CollectionDetailView
      loc={loc}
      collection={{
        id: 'PL1',
        provider_id: 'youtube',
        kind: 'playlist',
        title: 'My Mix',
        subtitle: 'Someone',
        cover_url: null,
        tracks: TRACKS,
        ...extra,
      }}
      startingItemId={null}
      playingUris={currentPlayingUri ? [currentPlayingUri] : []}
      {...handlers}
    />,
  );
  return handlers;
}

describe('CollectionDetailView', () => {
  afterEach(cleanup);

  it('plays the whole list from Play all, or from the clicked row', () => {
    const { onPlayTracks } = renderCollection();

    fireEvent.click(screen.getByRole('button', { name: copy.playAll }));
    expect(onPlayTracks).toHaveBeenLastCalledWith(TRACKS, 0, true);

    fireEvent.click(screen.getByRole('button', { name: 'Play: Second' }));
    expect(onPlayTracks).toHaveBeenLastCalledWith(TRACKS, 1);
  });

  it('queues one track without playing it', () => {
    const { onQueueTracks, onPlayTracks } = renderCollection();

    fireEvent.click(screen.getAllByRole('button', { name: copy.playNext })[1]);

    expect(onQueueTracks).toHaveBeenCalledWith([TRACKS[1]], 'play_next');
    expect(onPlayTracks).not.toHaveBeenCalled();
  });

  it('marks the track that is playing', () => {
    renderCollection({}, buildProviderTrackUri('youtube', 'Second'));

    const current = screen.getAllByRole('listitem').filter((row) => row.getAttribute('aria-current') === 'true');
    expect(current.map((row) => row.textContent)).toEqual([expect.stringContaining('Second')]);
  });

  it('totals the length only when every track has one', () => {
    renderCollection();
    expect(screen.getByText(`6 ${loc.stats.minsUnit}`)).toBeTruthy();

    cleanup();
    renderCollection({ tracks: [TRACKS[0], track('Unknown', { duration_ms: null })] });
    expect(screen.queryByText(`3 ${loc.stats.minsUnit}`)).toBeNull();
  });

  it('adds an album column when the tracks name their albums', () => {
    renderCollection({ tracks: [track('First', { album: 'Debut' })] });

    expect(screen.getByText(loc.library.sortAlbum)).toBeTruthy();
    expect(screen.getByText('Debut')).toBeTruthy();
  });

  it('says so when there is nothing to play', () => {
    renderCollection({ tracks: [] });

    expect(screen.getByText(copy.emptyCollectionTitle)).toBeTruthy();
  });
});
