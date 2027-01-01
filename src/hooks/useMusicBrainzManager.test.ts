import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { AlbumRecord, ReleaseCandidateDto } from '../types/library';
import { DEFAULT_PLAYBACK_STATUS, type PlaybackStatus } from '../types/player';
import { useMusicBrainzManager } from './useMusicBrainzManager';

const loc = getTranslations('en');
const makeAlbum = (id: number, title: string): AlbumRecord => ({
  id,
  title,
  album_artist: 'Yoko Kanno',
  year: 1995,
  cover_path: null,
});
const ALBUM = makeAlbum(42, 'Neon Genesis');
const OTHER = makeAlbum(43, 'Macross Plus');
const RELEASE = { mbid: 'release-1' } as ReleaseCandidateDto;
const COVER = 'auralune-media://localhost/cover/album/42?s=256&v=mock';

const playing = (uri: string): PlaybackStatus => ({
  ...DEFAULT_PLAYBACK_STATUS,
  current_track: { id: uri, track_id: null, uri, title: uri, artist: 'A', album: null, duration_ms: 1000 },
});

/** An answer of the backend that arrives when the test says so. */
function later<T>() {
  let answer: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer: (value: T) => act(async () => answer(value)) };
}

describe('useMusicBrainzManager hook', () => {
  const spies = {
    setAlbums: vi.fn(),
    loadLibrary: vi.fn(async () => {}),
    showMessage: vi.fn(),
    setTrackDirectCover: vi.fn(),
  };
  const mount = () =>
    renderHook(
      ({ status }) =>
        useMusicBrainzManager({ ...spies, loc, status, currentAlbum: ALBUM, currentPlayingTrack: null }),
      { initialProps: { status: playing('/m/a.flac') } },
    );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('populates search fields when handleOpenMbModal is called', () => {
    const { result } = mount();

    act(() => result.current.handleOpenMbModal(ALBUM));

    expect(result.current.selectedAlbumForMb).toEqual(ALBUM);
    expect(result.current.mbSearchTitle).toBe('Neon Genesis');
    expect(result.current.mbSearchArtist).toBe('Yoko Kanno');
    expect(result.current.mbCandidates).toEqual([]);
  });

  it('does not offer the releases of an album whose dialog was closed for another', async () => {
    const search = later<ReleaseCandidateDto[]>();
    invokeMock.mockReturnValue(search.promise);
    const { result } = mount();
    act(() => result.current.handleOpenMbModal(ALBUM));
    act(() => void result.current.handleSearchMusicBrainz());

    act(() => result.current.handleOpenMbModal(OTHER));
    expect(result.current.isSearchingMb).toBe(false);
    await search.answer([RELEASE]);

    expect(result.current.mbCandidates).toEqual([]);
  });

  it('leaves the dialog of another album open when a cover arrives', async () => {
    const cover = later<string>();
    invokeMock.mockReturnValue(cover.promise);
    const { result } = mount();
    act(() => result.current.handleOpenMbModal(ALBUM));
    act(() => void result.current.handleSelectCandidateAndFetchCover(RELEASE));

    act(() => result.current.handleOpenMbModal(OTHER));
    await cover.answer(COVER);

    expect(result.current.selectedAlbumForMb).toBe(OTHER);
  });

  describe('a cover from a file', () => {
    const picked = later<string>();

    it('is shown, and the library is read again', async () => {
      invokeMock.mockImplementation(async (command: string) =>
        command === 'pick_image_file' ? '/path/to/custom_cover.png' : COVER,
      );
      const { result } = mount();

      await act(() => result.current.handleUploadCustomCoverDirect(ALBUM));

      expect(spies.setTrackDirectCover).toHaveBeenCalledWith(COVER);
      expect(spies.showMessage).toHaveBeenCalledWith(loc.covers.customCoverSaved.replace('{0}', 'Neon Genesis'));
      expect(spies.loadLibrary).toHaveBeenCalled();
    });

    it('does not land on the song that started while it was chosen', async () => {
      invokeMock.mockImplementation(async (command: string) =>
        command === 'pick_image_file' ? picked.promise : COVER,
      );
      const { result, rerender } = mount();
      act(() => void result.current.handleUploadCustomCoverDirect(ALBUM));

      rerender({ status: playing('/m/b.flac') });
      await picked.answer('/path/to/custom_cover.png');

      expect(spies.loadLibrary).toHaveBeenCalled();
      expect(spies.setTrackDirectCover).not.toHaveBeenCalled();
    });
  });
});
