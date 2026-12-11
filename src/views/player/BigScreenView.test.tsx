import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, cleanup, screen } from '@testing-library/react';
import { BigScreenView } from './BigScreenView';
import { installCanvasMock } from '../../test/canvasMock';
import { invokeMock } from '../../test/ipcMock';
import { resetLyricsStoreForTests } from '../../components/player/lyricsStore';

describe('BigScreenView HUD visibility timer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installCanvasMock();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('hides the HUD after 3.5 s while playing even when parent re-renders continuously with fresh callbacks', () => {
    const onClose = vi.fn();
    const onPlayPause = vi.fn();

    const makeProps = (posMs: number) => ({
      title: 'Test Track',
      artist: 'Test Artist',
      isPlaying: true,
      positionMs: posMs,
      durationMs: 180_000,
      volume: 0.8,
      pitchSemitones: 0,
      tempoRatio: 1.0,
      onPlayPause: () => onPlayPause(),
      onPrev: () => {},
      onNext: () => {},
      onSeek: () => {},
      onVolumeChange: () => {},
      onToggleMute: () => {},
      formatVolumeValue: (g: number) => `${Math.round(g * 100)}%`,
      onClose: () => onClose(),
    });

    const { container, rerender } = render(<BigScreenView {...makeProps(0)} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('cursor-default');

    // Simulate parent re-renders every 250 ms over 3.25 s with inline callback identities
    for (let elapsed = 250; elapsed < 3500; elapsed += 250) {
      act(() => {
        vi.advanceTimersByTime(250);
        rerender(<BigScreenView {...makeProps(elapsed)} />);
      });
      expect(root.className).toContain('cursor-default');
    }

    // Completing 3.5 s hides the HUD
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(root.className).toContain('cursor-none');

    // Moving the mouse reveals the HUD again
    act(() => {
      fireEvent.mouseMove(window);
    });
    expect(root.className).toContain('cursor-default');

    // Window key handlers invoke the latest callbacks
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('BigScreenView karaoke', () => {
  beforeEach(() => {
    installCanvasMock();
    resetLyricsStoreForTests();
  });
  afterEach(cleanup);

  const props = {
    title: 'Song',
    artist: 'Singer',
    trackPath: '/music/song.flac',
    trackId: 7,
    isPlaying: true,
    positionMs: 12_750,
    durationMs: 180_000,
    volume: 0.8,
    pitchSemitones: 0,
    tempoRatio: 1,
    onPlayPause: () => {},
    onPrev: () => {},
    onNext: () => {},
    onSeek: () => {},
    onVolumeChange: () => {},
    onToggleMute: () => {},
    formatVolumeValue: (g: number) => String(g),
    onClose: () => {},
  };

  const serveLyrics = (lines: unknown[]) =>
    invokeMock.mockImplementation((cmd: string) =>
      Promise.resolve(
        {
          get_lyrics: { is_synced: true, lines, plain_lyrics: null, source: 'local_lrc' },
          get_status: { is_stems_active: false },
          list_stem_projects: [],
        }[cmd],
      ),
    );

  it('lets a text field opened over Big Screen have its spaces', () => {
    render(
      <>
        <BigScreenView {...props} />
        <input aria-label="search" />
      </>,
    );

    // `true`: nobody cancelled the key, so the space is typed.
    expect(fireEvent.keyDown(screen.getByLabelText('search'), { code: 'Space', key: ' ' })).toBe(true);
  });

  it('fills the current line word by word and says when there are no stems', async () => {
    serveLyrics([
      {
        time_ms: 12_000,
        text: 'When the night',
        words: [
          { time_ms: 12_000, end_ms: 12_500, text: 'When ' },
          { time_ms: 12_500, end_ms: 13_000, text: 'the ' },
          { time_ms: 13_000, end_ms: 13_500, text: 'night' },
        ],
      },
    ]);
    const { container } = render(<BigScreenView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Karaoke' }));

    expect(await screen.findByText(/no separated vocals/)).toBeTruthy();
    const sung = [...container.querySelectorAll('[data-sung]')].map((el) => el.getAttribute('data-sung'));
    expect(sung).toEqual(['100', '50', '0']);
  });

  it('highlights line-timed lyrics a whole line at a time', async () => {
    serveLyrics([{ time_ms: 12_000, text: 'When the night' }]);
    const { container } = render(<BigScreenView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Karaoke' }));

    await screen.findByText(/no separated vocals/);
    expect(container.querySelector('[aria-current]')?.textContent).toBe('When the night');
    expect(container.querySelector('[data-sung]')).toBeNull();
  });
});
