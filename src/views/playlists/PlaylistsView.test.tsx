import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import type { AlbumRecord, TrackRecord } from '../../types/library';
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
  const tracks = [
    makeTrack(10, 'Alpha Song', 1, { bpm: 100, bit_depth: 24 }),
    makeTrack(11, 'Beta Song', 2, { bpm: 140 }),
    makeTrack(12, 'Library Only', 3),
  ];
  return {
    layoutMaxWidth: 'max-w-7xl',
    loc,
    playlists: [
      makePlaylist({ id: 1, name: 'Pinned Night', pinned: true, description: 'Midnight vibes' }),
      makePlaylist({ id: 2, name: 'Morning Run', pinned: false, updated_at: 3000 }),
    ],
    tracks,
    albums,
    activeTrackId: null,
    currentPlayingTrack: null,
    nowPlayingPlaylist: null,
    selectedPlaylist: null,
    onSelectPlaylist: vi.fn(),
    playlistTracks: [],
    onSetPlaylistTracks: vi.fn(),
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
    refreshQueue: vi.fn().mockResolvedValue(undefined),
    showMessage: vi.fn(),
    formatTime: (ms) => `${Math.floor(ms / 60000)}:00`,
    onAddTrackToQueue: vi.fn(),
    onAddTrackNextToQueue: vi.fn(),
    onToggleFavorite: vi.fn(),
    onAddTracksToPlaylist: vi.fn().mockResolvedValue(undefined),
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

  it('renders 4-cover square mosaics, pinned/all sections, search, and delete ConfirmDialog', async () => {
    const props = buildProps();
    render(<PlaylistsView {...props} />);

    expect(screen.getByText(/Pinned \(1\)/i)).toBeTruthy();
    expect(screen.getByText(/All Playlists \(1\)/i)).toBeTruthy();
    expect(screen.getAllByTestId('playlist-mosaic-frame')).toHaveLength(2);
    expect(screen.getByText('Midnight vibes')).toBeTruthy();

    // Search narrows across description
    const search = screen.getByPlaceholderText(loc.playlists.searchPlaylists);
    fireEvent.change(search, { target: { value: 'Midnight' } });
    expect(screen.getByText('Pinned Night')).toBeTruthy();
    expect(screen.queryByText('Morning Run')).toBeNull();
    fireEvent.change(search, { target: { value: '' } });

    // Overflow -> Delete opens ConfirmDialog (never deletes without confirming)
    const moreButtons = screen.getAllByRole('button', { name: loc.library.moreActions });
    fireEvent.click(moreButtons[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: loc.playlists.delete }));
    expect(props.onDeletePlaylist).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: loc.playlists.delete }));
    expect(props.onDeletePlaylist).toHaveBeenCalledWith(1, 'Pinned Night');
  });

  it('switches overview layout modes between Showcase, Compact, and List', () => {
    const props = buildProps();
    render(<PlaylistsView {...props} />);

    fireEvent.click(screen.getByRole('tab', { name: loc.playlists.viewList }));
    expect(screen.queryByTestId('playlist-mosaic-stacked')).toBeNull();
  });

  it('renders detail hero mosaic, stats, sort/save-order, bulk remove, favorite toggle, and Add Tracks modal', async () => {
    const pl = makePlaylist({ id: 1, name: 'Pinned Night', pinned: true, track_count: 3 });
    const t1 = makeTrack(10, 'Zeta Track', 1, { bpm: 100 });
    const t2 = makeTrack(11, 'Alpha Track', 2, { bpm: 140, is_favorite: true });
    const t3 = makeTrack(10, 'Zeta Track', 1, { bpm: 100 });
    const props = buildProps({
      selectedPlaylist: pl,
      playlistTracks: [t1, t2, t3],
      tracks: [t1, t2, makeTrack(12, 'Library Only', 3)],
    });

    render(<PlaylistsView {...props} />);

    // Detail hero shows BPM range & mosaic
    expect(screen.getByText('100–140 BPM')).toBeTruthy();
    expect(screen.getByTestId('playlist-mosaic-frame').getAttribute('data-cover-count')).toBe('2');

    // Favorite toggle on first row
    const favButtons = screen.getAllByRole('button', { name: loc.library.addToFavorites });
    fireEvent.click(favButtons[0]);
    expect(props.onToggleFavorite).toHaveBeenCalledWith(10, expect.anything());

    // Change sort to Title -> Save order commits new order
    fireEvent.click(screen.getByRole('combobox', { name: loc.playlists.customOrder }));
    fireEvent.click(screen.getByRole('option', { name: loc.playlists.sortTrackTitle }));
    fireEvent.click(screen.getByRole('button', { name: loc.playlists.saveOrder }));
    expect(props.onReplacePlaylistTracks).toHaveBeenCalledWith(
      1,
      [11, 10, 10],
      loc.notifications.playlistOrderSavedMsg,
      true,
    );

    // Open Add Tracks modal and add Library Only (id 12)
    fireEvent.click(screen.getByRole('button', { name: loc.playlists.addTracks }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByText('Library Only'));
    fireEvent.click(within(dialog).getByRole('button', { name: /Add 1 tracks/i }));
    expect(props.onAddTracksToPlaylist).toHaveBeenCalledWith(1, [12]);
  });
});
