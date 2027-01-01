import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, act, cleanup, waitFor } from '@testing-library/react';
import React from 'react';
import { useLibraryManager } from './useLibraryManager';
import { getTranslations } from '../i18n';
import type { PlaybackStatus } from '../types/playback';
import type { AlbumRecord, AlbumWithStatsRecord, LibraryTrackPage, LibraryTrackQuery, TrackRecord } from '../types/library';
import { invokeMock as mockInvoke } from '../test/ipcMock';

const eventListeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((eventName: string, cb: (e: { payload: unknown }) => void) => {
    eventListeners.set(eventName, cb);
    return Promise.resolve(() => eventListeners.delete(eventName));
  }),
}));

const track = (id: number): TrackRecord =>
  ({ id, title: `Song ${id}`, artist: 'A', album_id: null, path: `/m/${id}.flac`, format: 'FLAC', duration_ms: 1000 }) as TrackRecord;

const album = (id: number, values: Partial<AlbumWithStatsRecord> = {}): AlbumWithStatsRecord =>
  ({ id, title: `Album ${id}`, album_artist: 'A', year: null, cover_path: null, track_count: 1, duration_ms: 1000, min_year: null, ...values }) as AlbumWithStatsRecord;

const pageOf = (tracks: TrackRecord[]): LibraryTrackPage => ({
  tracks,
  total: tracks.length,
  page: 1,
  page_size: 100,
  library_total: tracks.length,
  library_duration_ms: tracks.length * 1000,
  letter_offsets: [],
});

const IDLE_JOB = { running: false, phase: '', processed: 0, total: 0 };
/** What the backend answers about an empty library. */
const EMPTY_LIBRARY = new Map<string, unknown>([
  ['get_library_summary', { total_tracks: 0, total_albums: 0, total_duration_ms: 0 }],
  ['get_library_albums_with_stats', []],
  ['query_library_tracks', pageOf([])],
  ['list_smart_playlists', []],
  ['list_library_folders', []],
  ['get_library_refresh_progress', IDLE_JOB],
  ['get_cover_sync_progress', IDLE_JOB],
]);
const emptyAnswer = (cmd: string) => EMPTY_LIBRARY.get(cmd) ?? null;

function mockLibrary({ albums = [], page }: { albums?: AlbumWithStatsRecord[]; page: LibraryTrackPage }) {
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd === 'get_library_summary') return { total_tracks: page.library_total, total_albums: albums.length, total_duration_ms: page.library_duration_ms };
    if (cmd === 'get_library_albums_with_stats') return albums;
    if (cmd === 'query_library_tracks') return page;
    return emptyAnswer(cmd);
  });
}

/** The last query sent for the page on screen. */
const lastPageQuery = () =>
  (mockInvoke.mock.calls.filter(([cmd]) => cmd === 'query_library_tracks').at(-1)?.[1] as { query: LibraryTrackQuery } | undefined)?.query;

describe('useLibraryManager hook', () => {
  const loc = getTranslations('en');
  const showMessage = vi.fn();

  const mockStatus: PlaybackStatus = {
    state: 'Stopped',
    position_ms: 0,
    duration_ms: null,
    volume: 1.0,
    pitch_semitones: 0,
    tempo_ratio: 1,
    rate_ratio: 1,
    engine: 'Bypass',
    capabilities: {
      engine: 'Bypass',
      name: 'Direct',
      min_pitch_semitones: -24,
      max_pitch_semitones: 24,
      min_tempo_ratio: 0.15,
      max_tempo_ratio: 4,
      supports_formants: false,
      description: 'Bit-perfect direct stream without DSP',
    },
    equalizer_enabled: false,
    equalizer_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    current_track: null,
  };

  const setStatus = vi.fn();
  const setFilePath = vi.fn();
  const setActiveTrackId = vi.fn();
  const mainContentRef = React.createRef<HTMLElement>();

  const defaultProps = {
    mainContentRef,
    status: mockStatus,
    setStatus,
    setFilePath,
    setActiveTrackId,
    showMessage,
    loc,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockInvoke.mockImplementation(async (cmd: string) => emptyAnswer(cmd));
  });

  // The sort is shared by every mounted instance, so one left behind would send queries of its own.
  afterEach(cleanup);

  it('loads the totals, the albums and the first page', async () => {
    mockLibrary({ albums: [album(10, { cover_path: '/covers/10.jpg' })], page: pageOf([track(1)]) });
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await act(async () => {
      await result.current.loadLibrary();
    });

    expect(result.current.albums.map((a) => a.id)).toEqual([10]);
    expect(result.current.librarySummary.total_tracks).toBe(1);
    expect(result.current.trackPage?.tracks).toEqual([track(1)]);
    expect(result.current.albumsWithCoverCount).toBe(1);
    expect(result.current.albumsWithoutCoverCount).toBe(0);
  });

  it('asks the database for the search, the format and the facets', async () => {
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await act(async () => {
      result.current.setLibrarySearch(' neon ');
      result.current.setLibraryFormatFilter('mp3');
      result.current.setFacetSelectedComposer('Hiroyuki Sawano');
    });
    expect(lastPageQuery()).toMatchObject({ search: 'neon', format_filter: 'mp3', facet_composer: 'Hiroyuki Sawano', page: 1 });
  });

  it('goes back to the first page when the list changes', async () => {
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await act(async () => result.current.setTrackPageNumber(3));
    expect(lastPageQuery()).toMatchObject({ page: 3 });
    await act(async () => result.current.setLibrarySearch('neon'));
    expect(lastPageQuery()).toMatchObject({ page: 1, search: 'neon' });
  });

  it('says why the page could not be read, and shows it after a retry', async () => {
    let fails = true;
    mockLibrary({ page: pageOf([track(1)]) });
    const answer = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      if (fails) throw { code: 'storage', message: 'database is locked' };
      return answer(cmd, args);
    });
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await waitFor(() => expect(result.current.trackPageError).toContain('database is locked'));
    expect(result.current.trackPage).toBeNull();

    fails = false;
    await act(async () => {
      await result.current.loadLibrary();
    });
    await waitFor(() => expect(result.current.trackPageError).toBeNull());
    expect(result.current.trackPage?.tracks).toHaveLength(1);
  });

  it('applies a change of one song to the page on screen', async () => {
    mockLibrary({ page: pageOf([track(1), track(2)]) });
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await waitFor(() => expect(result.current.trackPage).not.toBeNull());
    act(() => result.current.updateTracks((prev) => prev.map((t) => (t.id === 2 ? { ...t, rating: 5 } : t))));
    expect(result.current.trackPage?.tracks.map((t) => t.rating)).toEqual([undefined, 5]);
  });

  it('cycles track sort order and field', () => {
    const { result } = renderHook(() => useLibraryManager(defaultProps));

    act(() => {
      result.current.handleSort('title');
    });
    expect(result.current.sortField).toBe('title');
    expect(result.current.sortOrder).toBe('asc');

    act(() => {
      result.current.handleSort('title');
    });
    expect(result.current.sortOrder).toBe('desc');
  });

  it('handleScanPaths reports the scan and respects skipAutoActivate', async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'scan_paths') {
        return { total_files_found: 1, new_or_updated_tracks: 1, skipped_unchanged: 0, relinked: 0, removed: 0, errors: 0 };
      }
      if (cmd === 'get_library_summary') return { total_tracks: 1, total_albums: 0, total_duration_ms: 1000 };
      if (cmd === 'query_library_tracks') return pageOf([track(1)]);
      return emptyAnswer(cmd);
    });

    const sampleStatus: PlaybackStatus = {
      ...mockStatus,
      current_track: {
        id: 'default-sample-track-skrzydla-biale',
        track_id: null,
        uri: '/sample.flac',
        title: 'Skrzydła Białe',
        artist: 'Das Letzte Kemonomimi',
        album: 'Skrzydła Białe',
        duration_ms: 56820,
      },
    };

    const { result } = renderHook(() =>
      useLibraryManager({
        ...defaultProps,
        status: sampleStatus,
      }),
    );

    let scanned = false;
    await act(async () => {
      scanned = await result.current.handleScanPaths(['/music/first.flac'], { skipAutoActivate: true });
    });

    expect(scanned).toBe(true);
    expect(mockInvoke).not.toHaveBeenCalledWith('set_active_track', expect.anything());
  });

  it('handleScanPaths surfaces indexing errors in toast when errors > 0', async () => {
    const showMessage = vi.fn();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'scan_paths') {
        return { total_files_found: 10, new_or_updated_tracks: 0, skipped_unchanged: 0, relinked: 0, removed: 0, errors: 10 };
      }
      return emptyAnswer(cmd);
    });

    const { result } = renderHook(() =>
      useLibraryManager({
        ...defaultProps,
        showMessage,
      }),
    );

    await act(async () => {
      await result.current.handleScanPaths(['/music/ef']);
    });

    expect(showMessage).toHaveBeenCalledWith(
      'Added to the library: 0 of 10 files. Could not be read: 10.',
      true,
    );
  });

  it('updates only the matching album when auralune://album-cover-updated fires', async () => {
    vi.useFakeTimers();
    eventListeners.clear();

    const { result } = renderHook(() => useLibraryManager(defaultProps));
    act(() => {
      result.current.setAlbums([
        album(1, { title: 'espressivo', album_artist: 'TENMON', cover_path: null }),
        album(2, { title: 'espressivo', album_artist: 'Other Artist', cover_path: null }),
      ]);
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(eventListeners.has('auralune://album-cover-updated')).toBe(true);

    act(() => {
      const cb = eventListeners.get('auralune://album-cover-updated')!;
      cb({
        payload: {
          album_id: 1,
          cover_path: 'auralune-media://localhost/cover/album/1?s=256&v=new',
          release_mbid: 'd38b402a-ee1b-427a-b10c-b8127596d59c',
        },
      });
      cb({
        payload: {
          album_id: 2,
          cover_path: 'auralune-media://localhost/cover/album/2?s=256&v=second',
          release_mbid: null,
        },
      });
    });

    // Not flushed before the 500 ms batch window elapses.
    expect(result.current.albums[0].cover_path).toBeNull();

    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(result.current.albums[0].cover_path).toBe('auralune-media://localhost/cover/album/1?s=256&v=new');
    expect(result.current.albums[0].release_mbid).toBe('d38b402a-ee1b-427a-b10c-b8127596d59c');
    expect(result.current.albums[1].cover_path).toBe('auralune-media://localhost/cover/album/2?s=256&v=second');
    vi.useRealTimers();
  });

  it('sorts albums by their totals, with unknown years last in both directions', () => {
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    const ids = () => result.current.sortedAlbums.map((a) => a.id);
    act(() => {
      result.current.setAlbums([
        album(1, { min_year: null, track_count: 5 }),
        album(2, { min_year: 2010, track_count: 9 }),
        album(3, { year: 2015, min_year: null, track_count: 1 }),
      ]);
      result.current.setAlbumSortField('year');
    });
    expect(ids()).toEqual([2, 3, 1]);
    act(() => result.current.setAlbumSortOrder('desc'));
    expect(ids()).toEqual([3, 2, 1]);
    act(() => result.current.setAlbumSortField('tracks'));
    expect(ids()).toEqual([2, 1, 3]);
  });

  it('reloads library when auralune://library-tags-refreshed fires with updates', async () => {
    eventListeners.clear();
    const refreshedAlbums: AlbumRecord[] = [
      { id: 1, title: 'Album', album_artist: 'Artist', year: 2018, cover_path: null },
    ];
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_library_albums_with_stats') return refreshedAlbums;
      return emptyAnswer(cmd);
    });

    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      const cb = eventListeners.get('auralune://library-tags-refreshed');
      cb?.({ payload: 4 });
      await Promise.resolve();
    });

    expect(result.current.albums).toEqual(refreshedAlbums);
  });

  it('still reloads when the tags were read again right after the library was loaded', async () => {
    vi.useFakeTimers();
    try {
      const albumLoads = () => mockInvoke.mock.calls.filter(([cmd]) => cmd === 'get_library_albums_with_stats').length;
      const { result } = renderHook(() => useLibraryManager(defaultProps));
      await act(async () => result.current.loadLibrary());
      const before = albumLoads();
      const refreshed = eventListeners.get('auralune://library-tags-refreshed');
      await act(async () => {
        refreshed?.({ payload: 4 });
        refreshed?.({ payload: 1 });
      });
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(albumLoads()).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the totals and the A–Z positions while turning pages', async () => {
    const listed = { ...pageOf([track(1)]), total: 300, library_total: 900, letter_offsets: [['A', 0]] as [string, number][] };
    let total = 300;
    mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd !== 'query_library_tracks') return emptyAnswer(cmd);
      const { query } = args as { query: LibraryTrackQuery };
      // The backend leaves out what the query does not ask for.
      return { ...listed, total, page: query.page, ...(query.skip_summary && { library_total: 0, letter_offsets: [] }) };
    });
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await waitFor(() => expect(result.current.trackPage?.page).toBe(1));

    await act(async () => result.current.setTrackPageNumber(2));
    expect(lastPageQuery()).toMatchObject({ page: 2, include_letter_offsets: false, skip_summary: true });
    expect(result.current.trackPage).toMatchObject({ page: 2, library_total: 900, letter_offsets: [['A', 0]] });
    expect(result.current.librarySummary.total_tracks).toBe(900);

    // A list of another length is not the one those numbers belong to.
    total = 299;
    await act(async () => result.current.setTrackPageNumber(3));
    expect(lastPageQuery()).toMatchObject({ page: 3, include_letter_offsets: true });
    expect(result.current.trackPage).toMatchObject({ page: 3, total: 299, library_total: 900 });
  });

  it('opens a saved smart playlist in its own order, whatever the table sort was', async () => {
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await act(async () => result.current.handleSort('title'));
    await act(async () => result.current.selectSmartPlaylist(4));
    expect(lastPageQuery()).toMatchObject({ smart_playlist_id: 4, smart_filter: null, sort_field: 'default', sort_order: 'asc' });
  });

  it('reads the open smart playlist again from its first page after its rules were saved', async () => {
    const rules = { match_mode: 'all' as const, rules: [], sort: null, limit: null };
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'save_smart_playlist') return 4;
      if (cmd === 'list_smart_playlists') return [{ id: 4, name: 'Best', rules }];
      if (cmd === 'query_library_tracks') return { ...pageOf([track(1)]), total: 300 };
      return emptyAnswer(cmd);
    });
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await act(async () => result.current.selectSmartPlaylist(4));
    await act(async () => result.current.setTrackPageNumber(2));
    const queries = () => mockInvoke.mock.calls.filter(([cmd]) => cmd === 'query_library_tracks').length;
    const before = queries();

    await act(async () => {
      await result.current.smartPlaylists.save(4, 'Best', rules);
    });

    expect(queries()).toBe(before + 1);
    expect(lastPageQuery()).toMatchObject({ smart_playlist_id: 4, page: 1, include_letter_offsets: true });
  });

  it('reads artists, list ids and the place of a track from the database', async () => {
    const artist = { name: 'Aiko', track_count: 3, guest_count: 0, album_count: 1, play_count: 0, duration_ms: 9, cover_album_id: null };
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_library_artists') return [artist];
      if (cmd === 'query_library_tracks') return { tracks: [], total: 3, page: 1, page_size: 100, library_total: 3, library_duration_ms: 9, letter_offsets: [] };
      if (cmd === 'query_library_track_ids') return [3, 1, 2];
      if (cmd === 'find_library_track_index') return 1;
      return emptyAnswer(cmd);
    });
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    await act(async () => {
      result.current.setLibrarySubView('artists');
      result.current.handleSort('title');
      result.current.setIsFacetsFilterEnabled(true);
    });

    expect(result.current.libraryArtists).toEqual([artist]);
    expect(await result.current.fetchListedTrackIds()).toEqual([3, 1, 2]);
    expect(await result.current.findListedTrack(1)).toBe(1);
    const query = expect.objectContaining({ sort_field: 'title' });
    expect(mockInvoke).toHaveBeenCalledWith('query_library_track_ids', { query });
    expect(mockInvoke).toHaveBeenCalledWith('find_library_track_index', { query, trackId: 1 });
  });

  it('handleScanPaths keeps album totals', async () => {
    const album = { id: 1, title: 'A', album_artist: 'B', year: null, cover_path: null, track_count: 3, duration_ms: 9, min_year: 2001 };
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'scan_paths') return { total_files_found: 1, new_or_updated_tracks: 1, skipped_unchanged: 0, relinked: 0, removed: 0, errors: 0 };
      if (cmd === 'get_library_summary') return { total_tracks: 3, total_albums: 1, total_duration_ms: 9 };
      if (cmd === 'get_library_albums_with_stats') return [album];
      if (cmd === 'query_library_tracks') return { ...pageOf([track(1)]), library_total: 3 };
      return emptyAnswer(cmd);
    });
    const { result } = renderHook(() => useLibraryManager(defaultProps));

    await act(async () => {
      await result.current.handleScanPaths(['/music/a.flac']);
    });

    expect(result.current.albums).toEqual([album]);
    expect(result.current.librarySummary?.total_tracks).toBe(3);
  });

  it('never gives the songs without an album a shared cover, or counts them as missing one', async () => {
    vi.useFakeTimers();
    eventListeners.clear();
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    act(() => {
      result.current.setAlbums([album(1, { title: 'Unknown Album', cover_path: null, is_placeholder: true }), album(2, { cover_path: null })]);
      result.current.setAlbumCoverFilter('missing-cover');
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.albumsWithoutCoverCount).toBe(1);
    expect(result.current.sortedAlbums.map((a) => a.id)).toEqual([2]);

    act(() => {
      eventListeners.get('auralune://album-cover-updated')!({ payload: { album_id: 1, cover_path: '/one-song.jpg', release_mbid: null } });
      vi.advanceTimersByTime(500);
    });
    expect(result.current.albums[0].cover_path).toBeNull();
    vi.useRealTimers();
  });

  it('keeps the newest answer when an older load ends last', async () => {
    const answers: Array<(albums: AlbumWithStatsRecord[]) => void> = [];
    mockInvoke.mockImplementation((cmd: string) =>
      cmd === 'get_library_albums_with_stats'
        ? new Promise((resolve) => answers.push(resolve))
        : Promise.resolve(emptyAnswer(cmd)),
    );
    const { result } = renderHook(() => useLibraryManager(defaultProps));
    act(() => void result.current.loadLibrary());
    act(() => void result.current.loadLibrary());

    await act(async () => answers[1]([album(1), album(2)]));
    await act(async () => answers[0]([album(1)]));

    expect(result.current.albums.map((a) => a.id)).toEqual([1, 2]);
  });

  it('leaves the file of a paused song alone when the library is empty', async () => {
    mockInvoke.mockImplementation(async (cmd: string) =>
      cmd === 'get_sample_track'
        ? { path: '/sample.flac', title: 'Skrzydła Białe', artist: 'A', album: null, duration_ms: 1000 }
        : emptyAnswer(cmd),
    );
    const own = { id: 'q-1', track_id: null, uri: '/m/own.flac', title: 'Own', artist: 'A', album: null, duration_ms: 1000 };
    const status: PlaybackStatus = { ...mockStatus, state: 'Paused', current_track: own };
    const { result } = renderHook(() => useLibraryManager({ ...defaultProps, status }));

    await act(() => result.current.loadLibrary());

    expect(mockInvoke).toHaveBeenCalledWith('get_sample_track');
    expect(setFilePath).not.toHaveBeenCalled();
  });

});
