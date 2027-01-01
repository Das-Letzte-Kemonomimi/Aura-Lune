// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerMoreMenu, type PlayerMoreMenuProps } from './PlayerMoreMenu';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS, type TrackRecord } from '../../../types/player';

const loc = getTranslations('en');

const sampleTrack: TrackRecord = {
  id: 7,
  title: 'Miniature garden',
  artist: 'TENMON & Eiichiro Yanagi',
  album_artist: 'TENMON',
  album_id: 1,
  disc_no: 1,
  track_no: 1,
  bit_depth: 24,
  file_size: 4096,
  modified_time: 1,
  path: '/music/miniature-garden.flac',
  duration_ms: 124000,
  format: 'FLAC',
  sample_rate: 96000,
  channels: 2,
  play_count: 3,
  last_played_at: null,
  is_favorite: false,
};

const queueItem = {
  id: 'q1',
  track_id: 7,
  title: 'Miniature garden',
  artist: 'TENMON',
  album: 'ef',
  uri: '/music/miniature-garden.flac',
  duration_ms: 124000,
};

function makeProps(overrides: Partial<PlayerMoreMenuProps> = {}): PlayerMoreMenuProps {
  return {
    loc,
    status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Playing', current_track: queueItem },
    currentPlayingTrack: sampleTrack,
    currentAlbum: null,
    albums: [],
    filePath: '/music/miniature-garden.flac',
    isQuickLoadOpen: false,
    setFilePath: vi.fn(),
    setIsQuickLoadOpen: vi.fn(),
    setStatsModalTrack: vi.fn(),
    handleLoadFile: vi.fn(),
    handleOpenContainingFolder: vi.fn(),
    handleOpenCoverPicker: vi.fn(),
    handleUploadCustomCoverDirect: vi.fn(),
    nowPlayingPlaylist: null,
    handleRemoveNowPlayingFromPlaylist: vi.fn(),
    setIsBigScreen: vi.fn(),
    showMessage: vi.fn(),
    toggleMiniPlayer: vi.fn(),
    ...overrides,
  };
}

/** Opens the menu and picks the item with this name. */
function pick(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name: loc.player.more }));
  fireEvent.click(screen.getByRole('menuitem', { name }));
}

describe('PlayerMoreMenu', () => {
  afterEach(cleanup);

  it('acts on the playing song: stats with its play count, containing folder', () => {
    const props = makeProps();
    render(<PlayerMoreMenu {...props} />);

    pick(`${loc.player.trackStats} (3 ${loc.player.plays})`);
    expect(props.setStatsModalTrack).toHaveBeenCalledWith(sampleTrack);

    pick(loc.queue.openContainingFolder);
    expect(props.handleOpenContainingFolder).toHaveBeenCalledWith('/music/miniature-garden.flac', expect.anything());
  });

  it('still opens stats for a file outside the library', () => {
    const props = makeProps({ currentPlayingTrack: null });
    render(<PlayerMoreMenu {...props} />);
    pick(new RegExp(loc.player.trackStats.replace(/[^\w ]/g, '.')));
    expect(props.setStatsModalTrack).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Miniature garden', path: '/music/miniature-garden.flac' }),
    );
  });

  it('matches or uploads a cover, also for a song whose album is not in the library', () => {
    const props = makeProps();
    render(<PlayerMoreMenu {...props} />);

    pick(loc.covers.matchCover);
    expect(props.handleOpenCoverPicker).toHaveBeenCalledWith(expect.objectContaining({ title: 'ef', album_artist: 'TENMON' }));

    pick(loc.covers.uploadCustomCover);
    expect(props.handleUploadCustomCoverDirect).toHaveBeenCalledWith(null);
  });

  it('removes the song from the playlist it came from', () => {
    const props = makeProps({ nowPlayingPlaylist: { playlistId: 3, playlistName: 'Road trip', trackId: 9, playlistIndex: 0 } });
    render(<PlayerMoreMenu {...props} />);
    fireEvent.click(screen.getByRole('button', { name: loc.player.more }));
    const item = screen.getByRole('menuitem', { name: loc.playlists.removeCurrent });
    expect(item.getAttribute('title')).toBe('Remove this track from the playlist "Road trip"');
    fireEvent.click(item);
    expect(props.handleRemoveNowPlayingFromPlaylist).toHaveBeenCalledTimes(1);
  });

  it('switches to full screen and the mini player', () => {
    const props = makeProps();
    render(<PlayerMoreMenu {...props} />);
    pick(loc.player.fullScreen);
    expect(props.setIsBigScreen).toHaveBeenCalledWith(true);
    pick(loc.nav.miniPlayer);
    expect(props.toggleMiniPlayer).toHaveBeenCalledTimes(1);
  });

  it('opens the path form, which plays the typed file and closes', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerMoreMenu {...props} />);
    pick(loc.player.openFile);
    expect(props.setIsQuickLoadOpen).toHaveBeenLastCalledWith(true);

    rerender(<PlayerMoreMenu {...props} isQuickLoadOpen />);
    fireEvent.click(screen.getByRole('button', { name: loc.player.load }));
    expect(props.handleLoadFile).toHaveBeenCalledWith('/music/miniature-garden.flac');
    expect(props.setIsQuickLoadOpen).toHaveBeenLastCalledWith(false);
  });

  it('offers no album cover for a song without an album', () => {
    const none = { id: 4, title: 'Unknown Album', album_artist: 'X', year: null, cover_path: null, is_placeholder: true };
    render(<PlayerMoreMenu {...makeProps({ currentAlbum: none })} />);
    fireEvent.click(screen.getByRole('button', { name: loc.player.more }));
    expect(screen.queryByRole('menuitem', { name: loc.covers.matchCover })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: loc.covers.uploadCustomCover })).toBeNull();
  });
});
