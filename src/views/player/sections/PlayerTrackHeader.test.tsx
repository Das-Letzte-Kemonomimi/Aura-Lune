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

    const albumButton = screen.getByRole('button', { name: 'Vollmond über Frankfurt' });
    fireEvent.click(albumButton);

    expect(handleOpenAlbumInLibrary).toHaveBeenCalledTimes(1);
    expect(handleOpenAlbumInLibrary).toHaveBeenCalledWith(sampleAlbum);
  });

  it('renders album name as plain text when currentAlbum is not in the library', () => {
    render(<PlayerTrackHeader {...makeProps({ currentAlbum: null })} />);

    expect(screen.getByText('Vollmond über Frankfurt')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Vollmond über Frankfurt' })).toBeNull();
  });

  it('renders a live stream badge when cleanLiveTitle is provided', () => {
    render(<PlayerTrackHeader {...makeProps({ cleanLiveTitle: 'Shibuya Radio' })} />);
    expect(screen.getByText('LIVE: Shibuya Radio')).toBeTruthy();
  });

  it('tells which playlist the playing song comes from', () => {
    const loc = getTranslations('en');
    render(
      <PlayerTrackHeader
        {...makeProps({ loc, nowPlayingPlaylist: { playlistId: 3, playlistName: 'Road trip', trackId: 1, playlistIndex: 0 } })}
      />,
    );
    expect(screen.getByText('Playing from playlist: Road trip')).toBeTruthy();
  });

  it('shows no playlist badge when the song did not come from a playlist', () => {
    const loc = getTranslations('en');
    render(<PlayerTrackHeader {...makeProps({ loc })} />);
    expect(screen.queryByText(/Playing from playlist/)).toBeNull();
  });

  it('keeps the artist and album metadata row locked to a single non-wrapping line', () => {
    render(
      <PlayerTrackHeader
        {...makeProps({
          effectiveDisplayArtist: 'A Very Long Artist Name That Would Otherwise Wrap Onto A Second Line',
        })}
      />,
    );

    const artistEl = screen.getByText('A Very Long Artist Name That Would Otherwise Wrap Onto A Second Line');
    const row = artistEl.parentElement as HTMLElement;
    expect(row.className).toContain('h-5');
    expect(row.className).not.toContain('flex-wrap');
    expect(artistEl.className).toContain('truncate');
  });
});
