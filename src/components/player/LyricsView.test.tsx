import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';
import { LyricsView } from './LyricsView';
import { resetLyricsStoreForTests } from './lyricsStore';

describe('LyricsView messages', () => {
  beforeEach(() => {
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
