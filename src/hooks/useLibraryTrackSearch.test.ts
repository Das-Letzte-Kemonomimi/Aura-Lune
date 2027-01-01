import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import type { LibraryTrackQuery, TrackRecord } from '../types/library';
import { useLibraryTrackSearch } from './useLibraryTrackSearch';

const TOTAL = 450;

it('lists every song once when a search with several pages is shown again', async () => {
  invokeMock.mockImplementation(async (_command: string, { query }: { query: LibraryTrackQuery }) => {
    const { page, page_size: size } = query;
    const length = Math.min(size, TOTAL - (page - 1) * size);
    return { total: TOTAL, tracks: Array.from({ length }, (_, i) => ({ id: (page - 1) * size + i }) as TrackRecord) };
  });
  const { result, rerender } = renderHook(({ isOpen }) => useLibraryTrackSearch('', isOpen), {
    initialProps: { isOpen: true },
  });
  await waitFor(() => expect(result.current.tracks).toHaveLength(200));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.tracks).toHaveLength(400));

  rerender({ isOpen: false });
  rerender({ isOpen: true });
  await act(async () => {});

  expect(result.current.tracks?.map(({ id }) => id)).toEqual(Array.from({ length: 400 }, (_, i) => i));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.tracks).toHaveLength(TOTAL));
  expect(result.current.hasMore).toBe(false);
});
