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

  it('keeps the cover action buttons bounded and wrappable inside a 2-column grid', () => {
    const handleOpenCoverPicker = vi.fn();
    const handleUploadCustomCoverDirect = vi.fn();
    render(<PlayerVisualColumn {...makeProps({ handleOpenCoverPicker, handleUploadCustomCoverDirect })} />);

    const matchBtn = screen.getByRole('button', { name: 'Match Cover' });
    const uploadBtn = screen.getByRole('button', { name: 'Upload Custom Cover' });
    const row = matchBtn.parentElement;

    expect(row).not.toBeNull();
    expect(row?.className).toContain('grid-cols-2');
    expect(row?.className).toContain('max-w-66');
    expect(matchBtn.className).toContain('min-w-0');
    expect(matchBtn.className).toContain('whitespace-normal');
    expect(uploadBtn.className).toContain('min-w-0');
    expect(uploadBtn.className).toContain('whitespace-normal');

    fireEvent.click(matchBtn);
    expect(handleOpenCoverPicker).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Elma', album_artist: 'Yorushika' }),
    );

    fireEvent.click(uploadBtn);
    expect(handleUploadCustomCoverDirect).toHaveBeenCalledWith(null);
  });

  it('keeps the mode selector at one consistent max width across all visual modes', () => {
    const props = makeProps({ nowPlayingVisualMode: 'cover' });
    const { rerender } = render(<PlayerVisualColumn {...props} />);
    const coverTablistWidth = screen.getByRole('tablist').className;

    for (const mode of ['turntable', 'tape', 'vumeter'] as const) {
      rerender(<PlayerVisualColumn {...makeProps({ nowPlayingVisualMode: mode })} />);
      expect(screen.getByRole('tablist').className).toBe(coverTablistWidth);
      expect(screen.getByRole('tablist').className).toContain('max-w-69');
      expect(screen.getByRole('tablist').className).not.toContain('max-w-60');
    }
  });

  it('shows the cover on the vinyl sleeve and moves the tonearm with the track position', () => {
    const playingAt = (position_ms: number) =>
      makeProps({
        nowPlayingVisualMode: 'turntable',
        currentCover: '/covers/elma.jpg',
        status: { ...makeProps().status, position_ms },
      });
    const armAngle = () => parseFloat(screen.getByTestId('vinyl-tonearm').style.transform.replace('rotate(', ''));

    const { rerender } = render(<PlayerVisualColumn {...playingAt(0)} />);
    expect(screen.getByTestId('vinyl-sleeve-cover').getAttribute('src')).toContain('/covers/elma.jpg');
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
