import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PlayerVisualColumn, type PlayerVisualColumnProps } from './PlayerVisualColumn';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';
import { getTranslations } from '../../../i18n';
import { installCanvasMock } from '../../../test/canvasMock';

afterEach(cleanup);

function makeProps(overrides: Partial<PlayerVisualColumnProps> = {}): PlayerVisualColumnProps {
  return {
    nowPlayingVisualMode: 'cover',
    handleSelectNowPlayingVisualMode: vi.fn(),
    loc: getTranslations('en'),
    language: 'en',
    currentCover: null,
    currentPlayingTrack: null,
    tracks: [],
    handlePlayPause: vi.fn(),
    vinylRpm: 33,
    handleSelectVinylRpm: vi.fn(),
    setIsLoFiModalOpen: vi.fn(),
    tapeType: 'TYPE_II',
    handleSelectTapeType: vi.fn(),
    tapeSpeed: '7.5',
    handleSelectTapeSpeed: vi.fn(),
    currentAlbum: null,
    handleOpenCoverPicker: vi.fn(),
    albums: [],
    handleUploadCustomCoverDirect: vi.fn(),
    dspBadgeTitle: 'Direct Bypass',
    dspBadgeText: 'Bypass',
    status: {
      ...DEFAULT_PLAYBACK_STATUS,
      state: 'Playing',
      current_track: {
        id: 'q-1',
        track_id: 1,
        uri: '/music/rain.flac',
        title: 'Rain and Cappuccino',
        artist: 'Yorushika',
        album: 'Elma',
        duration_ms: 240_000,
      },
    },
    ...overrides,
  };
}

describe('PlayerVisualColumn', () => {
  beforeEach(() => {
    installCanvasMock();
  });

  it('opens the cover picker and the upload from the cover action buttons', () => {
    const handleOpenCoverPicker = vi.fn();
    const handleUploadCustomCoverDirect = vi.fn();
    render(<PlayerVisualColumn {...makeProps({ handleOpenCoverPicker, handleUploadCustomCoverDirect })} />);

    const matchBtn = screen.getByRole('button', { name: 'Match Cover' });
    const uploadBtn = screen.getByRole('button', { name: 'Upload Custom Cover' });

    fireEvent.click(matchBtn);
    expect(handleOpenCoverPicker).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Elma', album_artist: 'Yorushika' }),
    );

    fireEvent.click(uploadBtn);
    expect(handleUploadCustomCoverDirect).toHaveBeenCalledWith(null);
  });

  it('shows the cover on the record label and moves the tonearm with the track position', () => {
    const playingAt = (position_ms: number) =>
      makeProps({
        nowPlayingVisualMode: 'turntable',
        currentCover: '/covers/elma.jpg',
        status: { ...makeProps().status, position_ms },
      });
    const armAngle = () => parseFloat(screen.getByTestId('vinyl-tonearm').style.transform.replace('rotate(', ''));

    const { rerender } = render(<PlayerVisualColumn {...playingAt(0)} />);
    expect(screen.getByTestId('vinyl-label-cover').getAttribute('src')).toContain('/covers/elma.jpg');
    const atStart = armAngle();

    rerender(<PlayerVisualColumn {...playingAt(200_000)} />);
    expect(armAngle()).toBeGreaterThan(atStart);
  });

  it('displays a loading indicator on top of the cover while a remote cover is loading', () => {
    const { rerender } = render(
      <PlayerVisualColumn
        {...makeProps({
          currentCover: '/radio-covers/nightwave-plaza.jpg',
          isCoverLoading: true,
        })}
      />,
    );

    expect(screen.getByRole('status', { name: 'Loading cover...' })).toBeTruthy();

    rerender(
      <PlayerVisualColumn
        {...makeProps({
          currentCover: 'https://i.plaza.one/live-song.jpg',
          isCoverLoading: false,
        })}
      />,
    );

    expect(screen.queryByRole('status', { name: 'Loading cover...' })).toBeNull();
  });
});
