import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { openAlbumInLibrary, useNowPlayingNavigation, type UseNowPlayingNavigationOptions } from './useNowPlayingNavigation';
import { invokeMock } from '../test/ipcMock';

const makeOptions = (overrides: Partial<UseNowPlayingNavigationOptions> = {}): UseNowPlayingNavigationOptions => ({
  activeTab: 'player',
  setActiveTab: vi.fn(),
  librarySubView: 'albums',
  setLibrarySubView: vi.fn(),
  selectedAlbumDetail: null,
  handleOpenAlbumDetail: vi.fn(),
  setLibrarySearch: vi.fn(),
  setSelectedArtistName: vi.fn(),
  mainContentRef: { current: null },
  ...overrides,
});

describe('openAlbumInLibrary', () => {
  const album = { id: 3, title: 'Album' } as any;

  it('returns to the top on "Back" when opened from another tab', () => {
    const options = makeOptions();
    openAlbumInLibrary(options, album);
    expect(options.setLibrarySubView).toHaveBeenCalledWith('albums');
    expect(options.handleOpenAlbumDetail).toHaveBeenCalledWith(album, 0);
    expect(options.setActiveTab).toHaveBeenCalledWith('library');
  });

  it('keeps the grid position when opened from the album grid', () => {
    const options = makeOptions({ activeTab: 'library' });
    openAlbumInLibrary(options, album);
    expect(options.handleOpenAlbumDetail).toHaveBeenCalledWith(album, undefined);
  });
});

describe('useNowPlayingNavigation', () => {
  it('opens the artists view on the first primary artist and clears the search', async () => {
    invokeMock.mockResolvedValue([
      { id: 3, name: 'Guest', role: 'featured' },
      { id: 1, name: 'Host', role: 'primary' },
      { id: 2, name: 'Second Host', role: 'primary' },
    ]);
    const options = makeOptions();
    const { result } = renderHook(() => useNowPlayingNavigation(options));
    await act(() => result.current.openArtist({ id: 7, artist: 'Host feat. Guest' } as any));
    expect(invokeMock).toHaveBeenCalledWith('get_track_artists', { trackId: 7 });
    expect(options.setLibrarySearch).toHaveBeenCalledWith('');
    expect(options.setLibrarySubView).toHaveBeenCalledWith('artists');
    expect(options.setSelectedArtistName).toHaveBeenCalledWith('Host');
    expect(options.setActiveTab).toHaveBeenCalledWith('library');
  });

  it('opens the artist tag of a track without credits', async () => {
    invokeMock.mockResolvedValue([]);
    const options = makeOptions();
    const { result } = renderHook(() => useNowPlayingNavigation(options));
    await act(() => result.current.openArtist({ id: 7, artist: 'Solo' } as any));
    expect(options.setSelectedArtistName).toHaveBeenCalledWith('Solo');
  });

  it('opens an artist by name without asking for credits', () => {
    const options = makeOptions();
    const { result } = renderHook(() => useNowPlayingNavigation(options));
    act(() => result.current.openArtistByName('Kitsune'));
    expect(options.setSelectedArtistName).toHaveBeenCalledWith('Kitsune');
    expect(options.setLibrarySearch).toHaveBeenCalledWith('');
    expect(options.setActiveTab).toHaveBeenCalledWith('library');
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
