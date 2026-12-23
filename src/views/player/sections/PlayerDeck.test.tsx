import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PlayerDeck, type PlayerDeckProps } from './PlayerDeck';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';
import { getTranslations } from '../../../i18n';
import { installCanvasMock } from '../../../test/canvasMock';

afterEach(cleanup);

function makeProps(overrides: Partial<PlayerDeckProps> = {}): PlayerDeckProps {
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
    dspBadgeTitle: 'Direct Bypass',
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

describe('PlayerDeck', () => {
  beforeEach(() => {
    installCanvasMock();
  });

  it('switches the display and starts playback from the cover', () => {
    const props = makeProps();
    render(<PlayerDeck {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Tape' }));
    expect(props.handleSelectNowPlayingVisualMode).toHaveBeenCalledWith('tape');
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(props.handlePlayPause).toHaveBeenCalledTimes(1);
  });

  it('shows the cover on the record label and moves the tonearm with the track position', () => {
    const playingAt = (position_ms: number) =>
      makeProps({
        nowPlayingVisualMode: 'turntable',
        currentCover: '/covers/elma.jpg',
        status: { ...makeProps().status, position_ms },
      });
    const armAngle = () => parseFloat(screen.getByTestId('vinyl-tonearm').style.transform.replace('rotate(', ''));

    const { rerender } = render(<PlayerDeck {...playingAt(0)} />);
    expect(screen.getByTestId('vinyl-label-cover').getAttribute('src')).toContain('/covers/elma.jpg');
    const atStart = armAngle();

    rerender(<PlayerDeck {...playingAt(200_000)} />);
    expect(armAngle()).toBeGreaterThan(atStart);
  });

  it('displays a loading indicator on top of the cover while a remote cover is loading', () => {
    const { rerender } = render(
      <PlayerDeck
        {...makeProps({
          currentCover: '/radio-covers/nightwave-plaza.jpg',
          isCoverLoading: true,
        })}
      />,
    );

    expect(screen.getByRole('status', { name: 'Loading cover...' })).toBeTruthy();

    rerender(
      <PlayerDeck
        {...makeProps({
          currentCover: 'https://i.plaza.one/live-song.jpg',
          isCoverLoading: false,
        })}
      />,
    );

    expect(screen.queryByRole('status', { name: 'Loading cover...' })).toBeNull();
  });
});
