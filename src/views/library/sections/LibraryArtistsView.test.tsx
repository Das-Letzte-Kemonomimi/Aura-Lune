// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import type { ArtistSummary, ArtistTracks, MergedArtist, TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import type { ArtistLibraryItem } from '../../../hooks/useArtistsIndex';
import { broadcastTrackUpdate } from '../../../state/trackUpdates';
import { LibraryArtistsView, type LibraryArtistsViewProps } from './LibraryArtistsView';

const loc = getTranslations('en');
const text = loc.library.artistMerge;

const artist = (name: string): ArtistLibraryItem => ({
  key: name, name, trackCount: 1, guestCount: 1, albumCount: 1, totalDurationMs: 0, totalPlays: 0, sampleCover: null,
});
const summary = (name: string): ArtistSummary => ({
  name, track_count: 1, guest_count: 0, album_count: 1, play_count: 0, duration_ms: 0, cover_album_id: null,
});
const track = (id: number, title: string) => ({ id, title, path: `/m/${id}.flac`, album_id: id, duration_ms: 1000, format: 'FLAC' }) as TrackRecord;

let merged: MergedArtist[];
let artistTracks: ArtistTracks;
beforeEach(() => {
  merged = [];
  artistTracks = { own: [], guest: [] };
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'list_merged_artists') return merged;
    return command === 'get_artist_tracks' ? artistTracks : undefined;
  });
});
afterEach(cleanup);

async function openArtist(selectedArtistName: string | null, listed = selectedArtistName ?? '') {
  const albums = [
    { id: 1, title: 'Own album', album_artist: 'TENMON', year: 2020, cover_path: null },
    { id: 2, title: 'Guest album', album_artist: 'Yui', year: 2021, cover_path: null },
  ];
  const props = {
    loc,
    albums,
    albumById: new Map(albums.map((album) => [album.id, album])),
    libraryArtists: ['TENMON', '天門', 'Aiko', 'Various Artists'].map(summary),
    // The search of the page hides the other artists; the picker still offers them.
    filteredArtists: [artist(listed)],
    artistSortField: 'name',
    artistSortOrder: 'asc',
    librarySearch: '',
    selectedArtistName,
    setSelectedArtistName: vi.fn(),
    loadLibrary: vi.fn(async () => {}),
    onQueueTracks: vi.fn(),
    handlePlayLibraryTrack: vi.fn(),
    handleShuffleAll: vi.fn(),
    showMessage: vi.fn(),
  } as unknown as LibraryArtistsViewProps;
  await act(async () => {
    render(<LibraryArtistsView {...props} />);
  });
  return props;
}

const click = (element: HTMLElement) => act(async () => {
  fireEvent.click(element);
});

describe('the tracks of an artist', () => {
  const own = [track(1, 'First'), track(3, 'Second')];
  const guest = [track(2, 'Guest song')];

  it('are read when the artist opens and follow later changes', async () => {
    artistTracks = { own, guest };
    const props = await openArtist('TENMON');
    expect(invokeMock).toHaveBeenCalledWith('get_artist_tracks', { name: 'TENMON' });
    // Every track names its album; only the albums of own tracks also have a card.
    expect(screen.getAllByText('Own album')).toHaveLength(2);
    expect(screen.getAllByText('Guest album')).toHaveLength(1);
    expect(screen.getByText('Guest song')).toBeTruthy();

    await click(screen.getByText('Second'));
    expect(props.handlePlayLibraryTrack).toHaveBeenCalledWith(own[1], own);

    const favourites = () => screen.queryAllByRole('button', { name: loc.library.removeFromFavorites }).length;
    expect(favourites()).toBe(0);
    act(() => broadcastTrackUpdate((prev) => prev.map((t) => (t.id === 2 ? { ...t, is_favorite: true } : t))));
    expect(favourites()).toBe(1);
  });

  it('are rendered only near the visible part of a long list', async () => {
    artistTracks = { own: Array.from({ length: 900 }, (_, i) => track(i + 1, `Song ${i + 1}`)), guest: [] };
    await openArtist('TENMON');
    const table = screen.getByRole('table');
    expect(table.getAttribute('aria-rowcount')).toBe('901');
    expect(within(table).getAllByRole('row').length).toBeLessThan(200);
  });

  it('are read when a card is played, guest tracks only without own ones', async () => {
    artistTracks = { own, guest };
    const props = await openArtist(null, 'TENMON');
    await click(screen.getByRole('button', { name: loc.player.play }));
    expect(props.handlePlayLibraryTrack).toHaveBeenCalledWith(own[0], own);

    artistTracks = { own: [], guest };
    await click(screen.getByRole('button', { name: loc.library.addToQueue }));
    expect(props.onQueueTracks).toHaveBeenCalledWith(guest);
  });

  it('open from the card of the artist', async () => {
    const props = await openArtist(null, 'TENMON');
    await click(screen.getByRole('button', { name: 'TENMON' }));
    expect(props.setSelectedArtistName).toHaveBeenCalledWith('TENMON');
  });

  it('report a failed read', async () => {
    const props = await openArtist(null, 'TENMON');
    invokeMock.mockRejectedValue({ code: 'internal', message: 'Locked' });
    await click(screen.getByRole('button', { name: loc.player.play }));
    expect(props.showMessage).toHaveBeenCalledWith(expect.stringContaining('Locked'), true);
  });
});

describe('merging artists', () => {
  it('lists the artist under the picked one and opens it', async () => {
    const props = await openArtist('TENMON');
    await click(screen.getByRole('button', { name: text.open }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('button', { name: /TENMON/ })).toBeNull();
    expect(dialog.queryByRole('button', { name: /Various Artists/ })).toBeNull();

    fireEvent.change(dialog.getByLabelText(text.search), { target: { value: '門' } });
    expect(dialog.queryByRole('button', { name: /Aiko/ })).toBeNull();
    await click(dialog.getByRole('button', { name: /天門/ }));

    expect(invokeMock).toHaveBeenCalledWith('merge_artists', { name: 'TENMON', into: '天門' });
    expect(props.loadLibrary).toHaveBeenCalled();
    expect(props.setSelectedArtistName).toHaveBeenCalledWith('天門');
    expect(props.showMessage).toHaveBeenCalledWith(fmt(text.merged, 'TENMON', '天門'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the picker open when the merge fails', async () => {
    const props = await openArtist('TENMON');
    invokeMock.mockRejectedValue({ code: 'validation', message: 'Busy' });
    await click(screen.getByRole('button', { name: text.open }));
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: /Aiko/ }));
    expect(props.showMessage).toHaveBeenCalledWith(expect.stringContaining('Busy'), true);
    expect(props.setSelectedArtistName).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('shows the names merged into the artist and separates them again', async () => {
    merged = [{ name: 'TENMON', shown_as: '天門' }, { name: 'Ai', shown_as: 'Aiko' }];
    const props = await openArtist('天門');
    const names = within(screen.getByRole('group', { name: text.alsoListed }));
    expect(names.queryByText('Ai')).toBeNull();

    merged = [];
    await click(names.getByRole('button', { name: `${text.separate}: TENMON` }));
    expect(invokeMock).toHaveBeenCalledWith('unmerge_artist', { name: 'TENMON' });
    expect(props.loadLibrary).toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: text.alsoListed })).toBeNull();
  });

  it('offers no merge for the placeholder artists', async () => {
    await openArtist('Various Artists');
    expect(screen.queryByRole('button', { name: text.open })).toBeNull();
  });
});
