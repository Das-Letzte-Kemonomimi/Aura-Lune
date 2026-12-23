// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerTrackHeader, type PlayerTrackHeaderProps } from './PlayerTrackHeader';
import { DEFAULT_PLAYBACK_STATUS, type AlbumRecord } from '../../../types/player';
import { getTranslations } from '../../../i18n';

const sampleAlbum: AlbumRecord = {
  id: 42,
  title: 'Vollmond über Frankfurt',
  album_artist: 'In Extremo',
  year: 2006,
  cover_path: null,
  release_mbid: null,
};

function makeProps(overrides: Partial<PlayerTrackHeaderProps> = {}): PlayerTrackHeaderProps {
  return {
    loc: getTranslations('en'),
    status: {
      ...DEFAULT_PLAYBACK_STATUS,
      state: 'Playing',
      current_track: {
        id: 'q1',
        track_id: 1,
        title: 'Die Gier',
        artist: 'In Extremo',
        album: 'Vollmond über Frankfurt',
        uri: '/music/die-gier.flac',
        duration_ms: 210000,
      },
    },
    currentAlbum: sampleAlbum,
    cleanLiveTitle: null,
    nowPlayingPlaylist: null,
    effectiveDisplayTitle: 'Die Gier',
    effectiveDisplayArtist: 'In Extremo',
    handleOpenAlbumInLibrary: vi.fn(),
    ...overrides,
  };
}

describe('PlayerTrackHeader', () => {
  afterEach(() => {
    cleanup();
  });

  it('redirects to the library album view when clicking the album name', () => {
    const handleOpenAlbumInLibrary = vi.fn();
    render(<PlayerTrackHeader {...makeProps({ handleOpenAlbumInLibrary })} />);

    fireEvent.click(screen.getByRole('link', { name: 'Vollmond über Frankfurt' }));

    expect(handleOpenAlbumInLibrary).toHaveBeenCalledTimes(1);
    expect(handleOpenAlbumInLibrary).toHaveBeenCalledWith(sampleAlbum);
  });

  it('opens the album with Enter', () => {
    const handleOpenAlbumInLibrary = vi.fn();
    render(<PlayerTrackHeader {...makeProps({ handleOpenAlbumInLibrary })} />);
    fireEvent.keyDown(screen.getByRole('link', { name: 'Vollmond über Frankfurt' }), { key: 'Enter' });
    expect(handleOpenAlbumInLibrary).toHaveBeenCalledWith(sampleAlbum);
  });

  it('stays on the page when the album name was selected for copying', () => {
    const handleOpenAlbumInLibrary = vi.fn();
    render(<PlayerTrackHeader {...makeProps({ handleOpenAlbumInLibrary })} />);
    const album = screen.getByRole('link', { name: 'Vollmond über Frankfurt' });

    window.getSelection()?.selectAllChildren(album);
    fireEvent.click(album);
    expect(handleOpenAlbumInLibrary).not.toHaveBeenCalled();

    window.getSelection()?.removeAllRanges();
    fireEvent.click(album);
    expect(handleOpenAlbumInLibrary).toHaveBeenCalledTimes(1);
  });

  it('renders album name as plain text when currentAlbum is not in the library', () => {
    render(<PlayerTrackHeader {...makeProps({ currentAlbum: null })} />);

    expect(screen.getByText('Vollmond über Frankfurt')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Vollmond über Frankfurt' })).toBeNull();
  });

  it('renders a live stream badge when cleanLiveTitle is provided', () => {
    render(<PlayerTrackHeader {...makeProps({ cleanLiveTitle: 'Shibuya Radio' })} />);
    expect(screen.getByText('Shibuya Radio').parentElement?.textContent).toBe('LIVE: Shibuya Radio');
  });

  it('tells which playlist the playing song comes from', () => {
    render(
      <PlayerTrackHeader
        {...makeProps({ nowPlayingPlaylist: { playlistId: 3, playlistName: 'Road trip', trackId: 1, playlistIndex: 0 } })}
      />,
    );
    expect(screen.getByText('Playing from playlist: Road trip')).toBeTruthy();
  });

  it('shows no playlist badge when the song did not come from a playlist', () => {
    render(<PlayerTrackHeader {...makeProps()} />);
    expect(screen.queryByText(/Playing from playlist/)).toBeNull();
  });
});
