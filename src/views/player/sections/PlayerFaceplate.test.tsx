// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PlayerFaceplate } from './PlayerFaceplate';
import { DEFAULT_PLAYBACK_STATUS, type TrackRecord } from '../../../types/player';
import { getTranslations } from '../../../i18n';

vi.mock('./PlayerAtmosphereMenu', () => ({ PlayerAtmosphereMenu: () => null }));
vi.mock('./PlayerMoreMenu', () => ({ PlayerMoreMenu: () => null }));

afterEach(cleanup);

type PlayerFaceplateProps = ComponentProps<typeof PlayerFaceplate>;

const loc = getTranslations('en');

function makeProps(overrides: Partial<PlayerFaceplateProps> = {}): PlayerFaceplateProps {
  return {
    loc,
    status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Paused', volume: 0.8 },
    queue: { items: [], current_index: 0, shuffle: false, loop_mode: 'None', shuffle_order: [], shuffle_cursor: 0 },
    currentPlayingTrack: { id: 7, title: 'Garden', is_favorite: false } as TrackRecord,
    canAddNowPlayingToPlaylist: true,
    handleAddNowPlayingToPlaylist: vi.fn(),
    handleToggleFavorite: vi.fn(),
    handleCycleLoopMode: vi.fn(),
    handleNext: vi.fn(),
    handlePlayPause: vi.fn(),
    handlePrevious: vi.fn(),
    handleToggleShuffle: vi.fn(),
    handleToggleMute: vi.fn(),
    handleToggleVolumeUnit: vi.fn(),
    handleVolumeChange: vi.fn(),
    formatVolumeValue: (vol: number) => `${Math.round(vol * 100)}%`,
    volumeUnit: 'percent',
    ...overrides,
  } as PlayerFaceplateProps;
}

const button = (name: string) => screen.getByRole('button', { name });

describe('PlayerFaceplate', () => {
  it('drives playback', () => {
    const props = makeProps();
    render(<PlayerFaceplate {...props} />);
    fireEvent.click(button(loc.player.play));
    fireEvent.click(button(loc.player.next));
    fireEvent.click(button(loc.player.previous));
    expect(props.handlePlayPause).toHaveBeenCalledTimes(1);
    expect(props.handleNext).toHaveBeenCalledTimes(1);
    expect(props.handlePrevious).toHaveBeenCalledTimes(1);
  });

  it('shows shuffle and repeat as on, naming the repeat mode', () => {
    const queue = { ...makeProps().queue, shuffle: true, loop_mode: 'Track' as const };
    render(<PlayerFaceplate {...makeProps({ queue })} />);
    expect(button(loc.shortcuts.shuffle).getAttribute('aria-pressed')).toBe('true');
    expect(button(loc.player.loopTrack).getAttribute('aria-pressed')).toBe('true');
  });

  it('marks the song as a favourite and adds it to a playlist', () => {
    const props = makeProps();
    render(<PlayerFaceplate {...props} />);
    fireEvent.click(button(loc.player.favoriteAdd));
    expect(props.handleToggleFavorite).toHaveBeenCalledWith(7, expect.anything());
    fireEvent.click(button(loc.library.addToPlaylist));
    expect(props.handleAddNowPlayingToPlaylist).toHaveBeenCalledTimes(1);
  });

  it('shows a direct remove-from-playlist button when playing from a playlist', () => {
    const props = makeProps({
      nowPlayingPlaylist: { playlistId: 3, playlistName: 'Road trip', trackId: 7, playlistIndex: 0 },
      handleRemoveNowPlayingFromPlaylist: vi.fn(),
    });
    render(<PlayerFaceplate {...props} />);
    const removeBtn = button(loc.playlists.removeCurrent);
    expect(removeBtn.getAttribute('title')).toBe('Remove this track from the playlist "Road trip"');
    fireEvent.click(removeBtn);
    expect(props.handleRemoveNowPlayingFromPlaylist).toHaveBeenCalledTimes(1);
  });

  it('mutes and switches the volume unit', () => {
    const props = makeProps();
    render(<PlayerFaceplate {...props} />);
    fireEvent.click(button(loc.player.mute));
    expect(props.handleToggleMute).toHaveBeenCalledTimes(1);
    fireEvent.click(button('80%'));
    expect(props.handleToggleVolumeUnit).toHaveBeenCalledTimes(1);
  });
});
