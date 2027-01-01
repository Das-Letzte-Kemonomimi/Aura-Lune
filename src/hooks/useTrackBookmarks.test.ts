import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { useTrackBookmarks } from './useTrackBookmarks';

it('keeps the cue points of the track that plays when those of the one before arrive late', async () => {
  let answerFirst = (_points: { id: number }[]) => {};
  invokeMock.mockImplementation((command, args) => {
    if (command !== 'get_track_bookmarks') return Promise.resolve(null);
    if (args.trackId === 2) return Promise.resolve([{ id: 20 }]);
    return new Promise((resolve) => (answerFirst = resolve));
  });
  const { result, rerender } = renderHook(({ trackId }) => useTrackBookmarks(trackId), { initialProps: { trackId: 1 } });

  // A point was just added to the first track; the song changes before the new list is there.
  act(() => void result.current.refreshTrackBookmarks());
  rerender({ trackId: 2 });
  await waitFor(() => expect(result.current.currentTrackBookmarks).toEqual([{ id: 20 }]));
  await act(async () => answerFirst([{ id: 10 }]));

  expect(result.current.currentTrackBookmarks).toEqual([{ id: 20 }]);
});
