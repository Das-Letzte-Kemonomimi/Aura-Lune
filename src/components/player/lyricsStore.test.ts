import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type LyricsDto,
  loadTrackLyrics,
  pendingLyricsRequestsForTests,
  resetLyricsStoreForTests,
  useTrackLyrics,
} from './lyricsStore';

const lyrics = (text: string): LyricsDto => ({
  is_synced: false,
  lines: [],
  plain_lyrics: text,
  source: 'embedded',
});

/** A request that is answered when the test says so. */
function held() {
  let answer: (data: LyricsDto) => void = () => {};
  const request = new Promise<LyricsDto>((resolve) => {
    answer = resolve;
  });
  return { fetcher: () => request, answer: (text: string) => answer(lyrics(text)) };
}

describe('lyrics store', () => {
  beforeEach(resetLyricsStoreForTests);

  it('forgets every request once it has answered or failed', async () => {
    await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        loadTrackLyrics(`path:/music/${i}.flac`, () =>
          i === 7 ? Promise.reject(new Error('offline')) : Promise.resolve(null),
        ),
      ),
    );

    expect(pendingLyricsRequestsForTests()).toBe(0);
  });

  it('keeps the forced reload when the request before it answers first', async () => {
    const key = 'path:/music/a.flac';
    const { result } = renderHook(() => useTrackLyrics(key));
    const [older, newer] = [held(), held()];

    await act(async () => {
      const first = loadTrackLyrics(key, older.fetcher);
      const reload = loadTrackLyrics(key, newer.fetcher, true);
      older.answer('old');
      await first;
      newer.answer('new');
      await reload;
    });

    expect(result.current.lyrics?.plain_lyrics).toBe('new');
  });
});
