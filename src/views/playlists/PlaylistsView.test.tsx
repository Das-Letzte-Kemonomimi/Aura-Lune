import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import { fmt } from '../../utils/fmt';
import type { Playlist } from '../../types/playlist';
import { PlaylistsView, type PlaylistsViewProps } from './PlaylistsView';

const loc = getTranslations('en');

function makeAlbum(id: number, title: string, cover_path: string): AlbumRecord {
  return { id, title, album_artist: `Artist ${id}`, year: null, cover_path };
}

function makeTrack(id: number, title: string, album_id: number, overrides: Partial<TrackRecord> = {}): TrackRecord {
  return {
    id,
    path: `/music/${id}.flac`,
    title,
    artist: `Artist ${id}`,
    album_artist: null,
    album_id,
    disc_no: null,
    track_no: null,
    duration_ms: 180_000,
    format: 'FLAC',
    sample_rate: 44100,
    channels: 2,
    bit_depth: 16,
    file_size: 10_000,
    modified_time: 1000,
    is_favorite: false,
    bpm: 120,
    ...overrides,
  };
}

function makePlaylist(overrides: Partial<Playlist> & { id: number; name: string }): Playlist {
  return {
    created_at: 1000,
    updated_at: 2000,
    track_count: 2,
    description: '',
    pinned: false,
    total_duration_ms: 360_000,
    cover_urls: ['/c1.jpg', '/c2.jpg', '/c3.jpg', '/c4.jpg'],
    cover_album_ids: [1, 2, 3, 4],
    custom_cover_url: null,
    preview_artists: ['Band A', 'Band B'],
    has_hi_res: false,
    ...overrides,
  };
}

function buildProps(overrides: Partial<PlaylistsViewProps> = {}): PlaylistsViewProps {
  const albums = [
    makeAlbum(1, 'Album 1', '/c1.jpg'),
    makeAlbum(2, 'Album 2', '/c2.jpg'),
    makeAlbum(3, 'Album 3', '/c3.jpg'),
    makeAlbum(4, 'Album 4', '/c4.jpg'),
  ];
  return {
    loc,
    playlists: [
      makePlaylist({ id: 1, name: 'Pinned Night', pinned: true, description: 'Midnight vibes' }),
      makePlaylist({ id: 2, name: 'Morning Run', pinned: false, updated_at: 3000 }),
    ],
    albums,
    activeTrackId: null,
    currentPlayingTrack: null,
    nowPlayingPlaylist: null,
    selectedPlaylist: null,
    playlistTracks: [],
    isLoadingTracks: false,
    onCreatePlaylist: vi.fn().mockResolvedValue(9),
    onUpdatePlaylistDetails: vi.fn().mockResolvedValue(true),
    onTogglePinPlaylist: vi.fn().mockResolvedValue(undefined),
    onDuplicatePlaylist: vi.fn().mockResolvedValue(10),
    onPickPlaylistCover: vi.fn().mockResolvedValue(undefined),
    onClearPlaylistCover: vi.fn().mockResolvedValue(undefined),
    onImportPlaylistM3u8: vi.fn(),
    onExportPlaylistM3u8: vi.fn(),
    onDeletePlaylist: vi.fn().mockResolvedValue(undefined),
    onOpenPlaylist: vi.fn(),
    onPlayPlaylist: vi.fn(),
    onShufflePlaylist: vi.fn(),
    onAddPlaylistToQueue: vi.fn(),
    onPlayLibraryTrack: vi.fn(),
    onShuffleAll: vi.fn(),
    onAddTrackToQueue: vi.fn(),
    onAddTrackNextToQueue: vi.fn(),
    onAddUrisToQueue: vi.fn().mockResolvedValue(undefined),
    onToggleFavorite: vi.fn(),
    onSetTrackRating: vi.fn(),
    onShowTrackStats: vi.fn(),
    smartPlaylists: { draft: null, openNew: vi.fn() } as unknown as PlaylistsViewProps['smartPlaylists'],
    onCreatePlaylistWithTracks: vi.fn().mockResolvedValue(undefined),
    onAddTracksToPlaylist: vi.fn().mockResolvedValue(true),
    onRemoveTrackFromPlaylist: vi.fn(),
    onRemoveTracksFromPlaylist: vi.fn().mockResolvedValue(undefined),
    onMovePlaylistTracks: vi.fn().mockResolvedValue(undefined),
    onReplacePlaylistTracks: vi.fn().mockResolvedValue(undefined),
    onOpenAlbum: vi.fn(),
    onEditTags: vi.fn(),
    onCreateStemProject: vi.fn(),
    onOpenContainingFolder: vi.fn(),
    ...overrides,
  };
}

describe('PlaylistsView', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  const openNight = (overrides: Partial<PlaylistsViewProps> = {}) => {
    const zeta = makeTrack(10, 'Zeta Track', 1, { bpm: 100 });
    const alpha = makeTrack(11, 'Alpha Track', 2, { bpm: 140, is_favorite: true });
    return buildProps({
      selectedPlaylist: makePlaylist({ id: 1, name: 'Pinned Night', pinned: true, track_count: 3 }),
      playlistTracks: [zeta, alpha, zeta],
      ...overrides,
    });
  };
  const sortByTitle = () =>
    fireEvent.click(within(screen.getAllByRole('columnheader')[2]).getByRole('button', { name: loc.library.sortTitle }));
  const rows = () => screen.getAllByRole('row').slice(1);
  /** The More menu of the open playlist, not the ones on the shelf. */
  const openPlaylistMenu = () => {
    const hero = screen.getByRole('heading', { name: /Pinned Night/ }).closest('header')!;
    fireEvent.click(within(hero).getByRole('button', { name: loc.library.moreActions }));
  };

  it('finds playlists by their description and opens one from the shelf', () => {
    const props = buildProps();
    render(<PlaylistsView {...props} />);

    expect(screen.getByText(loc.playlists.pickOne)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: loc.playlists.find }), { target: { value: 'Midnight' } });
    expect(screen.queryByRole('button', { name: 'Morning Run' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pinned Night' }));
    expect(props.onOpenPlaylist).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
  });

  it('acts on a playlist from its context menu and asks before deleting it', () => {
    const props = buildProps();
    render(<PlaylistsView {...props} />);

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Morning Run' }));
    fireEvent.click(screen.getByRole('menuitem', { name: loc.player.play }));
    expect(props.onPlayPlaylist).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Pinned Night' }));
    fireEvent.click(screen.getByRole('menuitem', { name: loc.playlists.delete }));
    expect(props.onDeletePlaylist).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: loc.playlists.delete }));
    expect(props.onDeletePlaylist).toHaveBeenCalledWith(1, 'Pinned Night');
  });

  it('describes the open playlist and marks it on the shelf', () => {
    render(<PlaylistsView {...openNight()} />);
    expect(screen.getByRole('button', { name: 'Pinned Night' }).getAttribute('aria-current')).toBe('true');
    expect(screen.getByText(/100–140 BPM/)).toBeTruthy();
  });

  it('counts the credited artists of the open playlist, not the spellings in its tags', async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_primary_artists' ? { 10: ['Aiko'], 11: ['Aiko'] } : undefined));
    render(<PlaylistsView {...openNight()} />);
    await waitFor(() => expect(screen.getByText(new RegExp(fmt(loc.playlists.artistsCount, '1')))).toBeTruthy());
    expect(invokeMock).toHaveBeenCalledWith('get_primary_artists', { trackIds: [10, 11] });
  });

  it('sorts by a column header and keeps that order when asked', async () => {
    const props = openNight();
    render(<PlaylistsView {...props} />);

    sortByTitle();
    expect(within(rows()[0]).getByText('Alpha Track')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: loc.playlists.saveOrder }));
    expect(props.onReplacePlaylistTracks).toHaveBeenCalledWith(1, [11, 10, 10], loc.notifications.playlistOrderSavedMsg, true);
  });

  it('offers to move a song only while the playlist is in its own order', () => {
    render(<PlaylistsView {...openNight()} />);
    const openRowMenu = () => fireEvent.click(screen.getAllByRole('button', { name: loc.library.moreActions }).at(-1)!);
    openRowMenu();
    expect(screen.getByRole('menuitem', { name: loc.queue.moveUp })).toBeTruthy();
    openRowMenu();

    sortByTitle();
    openRowMenu();
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: loc.queue.moveUp })).toBeNull();
  });

  it('never saves an order while a search hides songs', () => {
    render(<PlaylistsView {...openNight()} />);
    sortByTitle();
    fireEvent.change(screen.getByRole('textbox', { name: loc.playlists.searchTracks }), { target: { value: 'alpha' } });
    expect(rows()).toHaveLength(1);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: loc.playlists.saveOrder }).disabled).toBe(true);
  });

  it('moves a song with Alt and an arrow key, only in the playlist order', () => {
    const props = openNight();
    render(<PlaylistsView {...props} />);
    fireEvent.keyDown(rows()[0], { key: 'ArrowDown', altKey: true });
    expect(props.onMovePlaylistTracks).toHaveBeenCalledWith(1, [0], 2);

    fireEvent.change(screen.getByRole('textbox', { name: loc.playlists.searchTracks }), { target: { value: 'zeta' } });
    fireEvent.keyDown(rows()[1], { key: 'ArrowUp', altKey: true });
    expect(props.onMovePlaylistTracks).toHaveBeenCalledTimes(1);
  });

  it('removes only the selected one of two entries of the same song', () => {
    const props = openNight();
    render(<PlaylistsView {...props} />);
    fireEvent.click(within(rows()[2]).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: loc.playlists.removeSelected }));
    expect(props.onRemoveTracksFromPlaylist).toHaveBeenCalledWith(1, [2]);
  });

  it('removes a song directly from its inline row button without opening the menu', () => {
    const props = openNight();
    render(<PlaylistsView {...props} />);
    fireEvent.click(within(rows()[2]).getByRole('button', { name: loc.playlists.removeTrack }));
    expect(props.onRemoveTrackFromPlaylist).toHaveBeenCalledWith(1, 2, 10, expect.anything());
    expect(props.onPlayLibraryTrack).not.toHaveBeenCalled();
  });

  it('plays a song from its place in the playlist', () => {
    const props = openNight();
    render(<PlaylistsView {...props} />);
    fireEvent.click(rows()[2]);
    expect(props.onPlayLibraryTrack).toHaveBeenCalledWith(
      expect.objectContaining({ id: 10 }),
      expect.any(Array),
      expect.objectContaining({ id: 1 }),
      2,
    );
  });

  it('removes the repeated entries of a song, keeps the first of each and says how many went', () => {
    const props = openNight();
    render(<PlaylistsView {...props} />);

    openPlaylistMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: fmt(loc.playlists.removeDuplicates, '1') }));

    expect(props.onReplacePlaylistTracks).toHaveBeenCalledTimes(1);
    expect(props.onReplacePlaylistTracks).toHaveBeenCalledWith(
      1,
      [10, 11],
      fmt(loc.notifications.playlistDuplicatesRemovedMsg, '1'),
      true,
    );
  });

  it('adds the songs of the open playlist to the queue in their order, repeats included', () => {
    const onAddUrisToQueue = vi.fn().mockResolvedValue(undefined);
    render(<PlaylistsView {...openNight({ onAddUrisToQueue })} />);

    openPlaylistMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: loc.playlists.addToQueue }));

    expect(onAddUrisToQueue).toHaveBeenCalledWith(['/music/10.flac', '/music/11.flac', '/music/10.flac']);
  });

  it('adds library songs through the Add songs dialog, keeping the picks of an earlier search', async () => {
    const library = [makeTrack(12, 'Library Only', 3), makeTrack(13, 'Second Pick', 3)];
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd !== 'query_library_tracks') return undefined;
      const { search } = (args as { query: { search: string | null } }).query;
      const tracks = library.filter((t) => t.title.includes(search ?? ''));
      return { tracks, total: tracks.length };
    });
    const props = openNight();
    render(<PlaylistsView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: loc.playlists.addTracks }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(await within(dialog).findByText('Library Only'));
    fireEvent.change(within(dialog).getByRole('textbox', { name: loc.playlists.searchTracks }), { target: { value: 'Second' } });
    await waitFor(() => expect(within(dialog).queryByText('Library Only')).toBeNull());
    fireEvent.click(within(dialog).getByText('Second Pick'));
    fireEvent.click(within(dialog).getByRole('button', { name: /Add 2 tracks/i }));
    await waitFor(() => expect(props.onAddTracksToPlaylist).toHaveBeenCalledWith(1, [12, 13]));
  });

  it('keeps the Add songs dialog and the picks when adding fails', async () => {
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'query_library_tracks' ? { tracks: [makeTrack(12, 'Library Only', 3)], total: 1 } : undefined,
    );
    const onAddTracksToPlaylist = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    render(<PlaylistsView {...openNight({ onAddTracksToPlaylist })} />);
    fireEvent.click(screen.getByRole('button', { name: loc.playlists.addTracks }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(await within(dialog).findByText('Library Only'));
    const confirm = () => within(screen.getByRole('dialog')).getByRole('button', { name: /Add 1 track/i });
    fireEvent.click(confirm());
    await waitFor(() => expect(onAddTracksToPlaylist).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((confirm() as HTMLButtonElement).disabled).toBe(false));

    fireEvent.click(confirm());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onAddTracksToPlaylist).toHaveBeenLastCalledWith(1, [12]);
  });

  it('keeps typed playlist details when the cover changes, and starts from the saved ones when opened again', async () => {
    const props = openNight();
    const { rerender } = render(<PlaylistsView {...props} />);
    const openEditor = () => {
      openPlaylistMenu();
      fireEvent.click(screen.getByRole('menuitem', { name: loc.playlists.editDetails }));
    };
    const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
    openEditor();
    fireEvent.change(field(loc.playlists.nameLabel), { target: { value: 'Typed name' } });
    fireEvent.change(field(loc.playlists.descriptionLabel), { target: { value: 'Typed text' } });

    const playlists = props.playlists.map((pl) => ({ ...pl, custom_cover_url: '/new-cover.jpg' }));
    rerender(<PlaylistsView {...props} playlists={playlists} />);
    expect(field(loc.playlists.nameLabel).value).toBe('Typed name');
    expect(field(loc.playlists.descriptionLabel).value).toBe('Typed text');
    expect(screen.getByRole('dialog').querySelector('img')?.getAttribute('src')).toContain('/new-cover.jpg');

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: loc.common.cancel }));
    openEditor();
    expect(field(loc.playlists.nameLabel).value).toBe('Pinned Night');
    expect(field(loc.playlists.descriptionLabel).value).toBe('Midnight vibes');
  });

  it('adds a whole album through the Add songs dialog', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'query_library_tracks') return { tracks: [], total: 0 };
      return cmd === 'get_album_tracks' ? [makeTrack(20, 'One', 1), makeTrack(21, 'Two', 1)] : undefined;
    });
    const props = openNight();
    render(<PlaylistsView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: loc.playlists.addTracks }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: loc.playlists.tabAlbums }));
    fireEvent.click(within(dialog).getAllByRole('button', { name: loc.playlists.addAlbum })[0]);
    await waitFor(() => expect(props.onAddTracksToPlaylist).toHaveBeenCalledWith(1, [20, 21]));
    expect(invokeMock).toHaveBeenCalledWith('get_album_tracks', { albumId: 1 });
  });
});

describe('a long playlist', () => {
  const VIEW = 460;
  const LENGTH = 1_000;
  const longRows = () => screen.getAllByRole('row').slice(1);
  const position = (row: Element | null) => Number((row as HTMLElement | null)?.dataset.row);

  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW);
    // jsdom has no layout: the list moves up as its page scrolls.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const scrolled = this.getAttribute('role') === 'rowgroup' ? (this.closest('main')?.scrollTop ?? 0) : 0;
      return { top: -scrolled, height: 0 } as DOMRect;
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const openLong = () => {
    const songs = Array.from({ length: LENGTH }, (_, i) => makeTrack(i + 1, `Song ${i + 1}`, 1));
    const props = buildProps({
      selectedPlaylist: makePlaylist({ id: 1, name: 'Long', track_count: LENGTH }),
      playlistTracks: songs,
    });
    const view = render(
      <main>
        <PlaylistsView {...props} />
      </main>,
    );
    return { props, main: view.container.querySelector('main')! };
  };

  it('renders only the rows around the visible ones', () => {
    const { main } = openLong();
    expect(longRows().length).toBeLessThan(60);
    expect(screen.getByRole('table').getAttribute('aria-rowcount')).toBe(String(LENGTH + 1));

    main.scrollTop = 500 * 46;
    fireEvent.scroll(main);
    const shown = longRows().map(position);
    expect(shown).toContain(500);
    expect(shown).not.toContain(0);
    expect(shown.length).toBeLessThan(60);
  });

  it('goes to the last song with End, and selects up to it with Shift', () => {
    const { main } = openLong();
    const first = longRows()[0];
    first.focus();
    fireEvent.keyDown(first, { key: 'End', shiftKey: true });
    fireEvent.scroll(main);
    expect(position(document.activeElement)).toBe(LENGTH - 1);
    expect(screen.getByRole('button', { name: loc.playlists.removeSelected })).toBeTruthy();
    expect(longRows().every((row) => within(row).getByRole<HTMLInputElement>('checkbox').checked)).toBe(true);
  });

  it('drops a dragged song at its place in the playlist, not in the rendered rows', () => {
    const { props, main } = openLong();
    main.scrollTop = 500 * 46;
    fireEvent.scroll(main);
    for (const row of longRows()) {
      const top = (position(row) - 500) * 46;
      row.getBoundingClientRect = () => ({ top, height: 44 }) as DOMRect;
    }
    const row = longRows().find((candidate) => position(candidate) === 500)!;
    fireEvent.pointerDown(within(row).getByTitle(loc.queue.dragHandle), { button: 0, pointerId: 1, clientX: 0, clientY: 10 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 0, clientY: 5 * 46 + 1 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(props.onMovePlaylistTracks).toHaveBeenCalledWith(1, [500], 505);
  });
});
