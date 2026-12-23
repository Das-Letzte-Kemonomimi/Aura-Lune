import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';
import { livePlayback } from '../../state/livePlayback';
import { LyricsView } from './LyricsView';
import { resetLyricsStoreForTests } from './lyricsStore';

describe('LyricsView messages', () => {
  beforeEach(() => {
    // jsdom has no layout, so no scrollTo
    HTMLElement.prototype.scrollTo = vi.fn() as unknown as typeof HTMLElement.prototype.scrollTo;
    vi.useFakeTimers();
    resetLyricsStoreForTests();
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_lyrics') {
        return { lines: [], plain_lyrics: 'first line\nsecond line', is_synced: false, source: 'lrclib' };
      }
      return cmd === 'save_lyrics_lrc' ? '/music/song.lrc' : undefined;
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('places untimed lines where the separated vocals are sung', async () => {
    const loc = getTranslations('en').lyricsView;
    const onSeek = vi.fn();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_lyrics') {
        return { lines: [], plain_lyrics: 'first line\nsecond line', is_synced: false, source: 'lrclib' };
      }
      return cmd === 'get_singing_times'
        ? { from_vocals: true, stretches: [{ start_ms: 20_000, end_ms: 23_000 }, { start_ms: 90_000, end_ms: 93_000 }] }
        : undefined;
    });
    render(
      <LyricsView trackTitle="Song" trackArtist="Artist" trackId={7} durationSec={200} currentPositionMs={0} onSeek={onSeek} />,
    );
    await act(() => vi.advanceTimersByTimeAsync(0));

    fireEvent.click(screen.getAllByRole('button', { name: loc.autoDistribute })[0]);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(invokeMock).toHaveBeenCalledWith('get_singing_times', { trackId: 7 });

    fireEvent.click(screen.getByText('second line'));
    expect(onSeek).toHaveBeenLastCalledWith(90_000);
  });

  it('keeps the saved message its full time after an Auto-Sync just before', async () => {
    const loc = getTranslations('en').lyricsView;
    render(
      <LyricsView
        trackTitle="Song"
        trackArtist="Artist"
        trackPath="/music/song.flac"
        durationSec={200}
        currentPositionMs={0}
        currentLang="en"
        onSeek={vi.fn()}
      />,
    );
    await act(() => vi.advanceTimersByTimeAsync(0));

    fireEvent.click(screen.getAllByRole('button', { name: loc.autoDistribute })[0]);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    fireEvent.click(screen.getByRole('button', { name: loc.saveLrc }));
    await act(() => vi.advanceTimersByTimeAsync(3000));

    expect(screen.getByText(/\/music\/song\.lrc/)).toBeDefined();
  });
});

describe('LyricsView following the song', () => {
  const scrollTo = vi.fn();
  const LINES = [
    { time_ms: 1_000, end_ms: 3_000, text: 'first line' },
    { time_ms: 20_000, text: 'second line' },
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    resetLyricsStoreForTests();
    scrollTo.mockClear();
    HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo;
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'get_lyrics' ? { lines: LINES, plain_lyrics: null, is_synced: true, source: 'lrclib' } : undefined,
    );
  });
  afterEach(() => {
    cleanup();
    act(() => livePlayback.reset());
    vi.useRealTimers();
  });

  const show = async () => {
    const view = render(<LyricsView trackTitle="Song" trackArtist="Artist" currentPositionMs={0} onSeek={vi.fn()} />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    return view.container;
  };
  const goTo = (positionMs: number) => act(() => livePlayback.publish({ positionMs }));

  it('marks the line being sung, and the dots while nobody sings', async () => {
    const container = await show();
    goTo(1_500);
    expect(screen.getByRole('button', { name: 'first line' }).getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('[data-interlude=active]')).toBeNull();
    goTo(5_000);
    expect(container.querySelector('[aria-current]')).toBeNull();
    expect(container.querySelector('[data-interlude=active]')).toBeTruthy();
  });

  it('leaves the scrolling to the listener for a moment, then follows again', async () => {
    const container = await show();
    goTo(1_500);
    expect(scrollTo).toHaveBeenCalled();
    fireEvent.wheel(screen.getByText('second line'));
    scrollTo.mockClear();
    goTo(20_500);
    expect(scrollTo).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-follow]')?.textContent).toBe('second line');
  });
});
