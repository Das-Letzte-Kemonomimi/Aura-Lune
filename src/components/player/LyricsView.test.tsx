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
    HTMLElement.prototype.scrollTo = vi.fn();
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
    act(() => livePlayback.reset());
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

    fireEvent.click(screen.getByRole('button', { name: 'second line' }));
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

  it('shows why saving failed, until the next attempt works', async () => {
    const loc = getTranslations('en').lyricsView;
    let fails = true;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_lyrics') {
        return { lines: [{ time_ms: 1_000, text: 'one' }], plain_lyrics: null, is_synced: true, source: 'lrclib' };
      }
      if (cmd === 'save_lyrics_lrc' && fails) throw new Error('disk full');
      return '/music/song.lrc';
    });
    render(
      <LyricsView trackTitle="Song" trackArtist="Artist" trackPath="/music/song.flac" currentPositionMs={0} onSeek={vi.fn()} />,
    );
    await act(() => vi.advanceTimersByTimeAsync(0));

    fireEvent.click(screen.getByRole('button', { name: loc.saveLrc }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('alert').textContent).toContain('disk full');

    fails = false;
    fireEvent.click(screen.getByRole('button', { name: loc.saveLrc }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/\/music\/song\.lrc/)).toBeTruthy();
  });

  it('drops overlapping line end markers when saving LRC and keeps later line ends', async () => {
    const loc = getTranslations('en').lyricsView;
    const overlapping = [
      { time_ms: 10_000, end_ms: 14_000, text: 'first line' },
      { time_ms: 13_000, end_ms: 17_000, text: 'second line' },
    ];
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_lyrics') {
        return { lines: overlapping, plain_lyrics: null, is_synced: true, source: 'local_lrc' };
      }
      return cmd === 'save_lyrics_lrc' ? '/music/song.lrc' : undefined;
    });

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

    fireEvent.click(screen.getByRole('button', { name: loc.saveLrc }));
    await act(() => vi.advanceTimersByTimeAsync(0));

    const saveCall = invokeMock.mock.calls.find(([cmd]) => cmd === 'save_lyrics_lrc');
    if (!saveCall) throw new Error('expected save_lyrics_lrc call');
    const content = (saveCall[1] as { lrcContent: string }).lrcContent;
    expect(content).toContain('[00:10.00] first line');
    expect(content).not.toContain('[00:14.00]');
    expect(content).toContain('[00:13.00] second line');
    expect(content).toContain('[00:17.00]');

    // Verify the store itself dropped line 0's end_ms: shifting line 1 later and saving again must not resurrect [00:14.00].
    act(() => livePlayback.publish({ positionMs: 20_000 }));
    fireEvent.click(screen.getByRole('button', { name: loc.syncToggleOpen }));
    fireEvent.click(screen.getByRole('button', { name: 'second line' }));
    fireEvent.click(screen.getByRole('button', { name: `${loc.clickAtTime} [00:20.00]` }));
    invokeMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: loc.saveLrc }));
    await act(() => vi.advanceTimersByTimeAsync(0));

    const secondSave = invokeMock.mock.calls.find(([cmd]) => cmd === 'save_lyrics_lrc');
    if (!secondSave) throw new Error('expected second save_lyrics_lrc call');
    expect((secondSave[1] as { lrcContent: string }).lrcContent).not.toContain('[00:14.00]');
  });
});

describe('LyricsView manual sync', () => {
  const answer = (...texts: string[]) =>
    invokeMock.mockResolvedValue({
      lines: texts.map((text, i) => ({ time_ms: (i + 1) * 1_000, text })),
      plain_lyrics: null,
      is_synced: true,
      source: 'lrclib',
    });

  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn();
    resetLyricsStoreForTests();
  });
  afterEach(() => {
    cleanup();
    act(() => livePlayback.reset());
  });

  it('names the line it sets next, also after a refresh that brings fewer lines', async () => {
    const loc = getTranslations('en').lyricsView;
    answer('one', 'two', 'three');
    render(<LyricsView trackTitle="Song" trackArtist="Artist" currentPositionMs={0} onSeek={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'three' }));
    fireEvent.click(screen.getByRole('button', { name: loc.syncToggleOpen }));
    expect(screen.getByText('Sync Target (Line 1/3):')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'three' }));
    expect(screen.getByText('Sync Target (Line 3/3):')).toBeTruthy();

    answer('one', 'two');
    fireEvent.click(screen.getByRole('button', { name: loc.refreshTooltip }));
    expect(await screen.findByText('Sync Target (Line 2/2):')).toBeTruthy();

    act(() => livePlayback.publish({ positionMs: 65_000 }));
    fireEvent.click(screen.getByRole('button', { name: `${loc.clickAtTime} [01:05.00]` }));
    expect(screen.getByText('[01:05.00]')).toBeTruthy();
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
    HTMLElement.prototype.scrollTo = scrollTo;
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
