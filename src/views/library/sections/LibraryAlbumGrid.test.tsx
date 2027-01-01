import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import { LibraryAlbumGrid, type LibraryAlbumGridProps } from './LibraryAlbumGrid';

const loc = getTranslations('en');

afterEach(cleanup);

it('plays an album from its tile, and says so when its songs cannot be read', async () => {
  const album = { id: 7, title: 'Kyogen', album_artist: 'Ado', track_count: 1, duration_ms: 1000, year: null, min_year: null };
  const handlePlayAlbum = vi.fn();
  const showMessage = vi.fn();
  const props = {
    loc,
    albums: [album],
    sortedAlbums: [album],
    albumSortField: 'title',
    albumViewMode: 'grid',
    albumGridSize: 'medium',
    librarySearch: '',
    currentPlayingTrack: null,
    handlePlayAlbum,
    showMessage,
  } as unknown as LibraryAlbumGridProps;
  render(<LibraryAlbumGrid {...props} />);
  const play = screen.getByRole('button', { name: `${loc.player.play} Kyogen` });

  const tracks = [{ id: 1, title: 'Usseewa' }];
  invokeMock.mockResolvedValue(tracks);
  fireEvent.click(play);
  await waitFor(() => expect(handlePlayAlbum).toHaveBeenCalledWith(tracks));
  expect(invokeMock).toHaveBeenCalledWith('get_album_tracks', { albumId: 7 });

  invokeMock.mockRejectedValue({ code: 'internal', message: 'Locked' });
  fireEvent.click(play);
  await waitFor(() => expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('Locked'), true));
});
