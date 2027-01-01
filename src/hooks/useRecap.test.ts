import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { invokeMock } from '../test/ipcMock';
import { useRecap, useTrackListeningStats } from './useRecap';
import { cachedRecap, clearRecapCache, loadRecap } from '../state/recapCache';
import type { Recap, RecapRange } from '../types/recap';

const listenState = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, cb: (event: { payload: unknown }) => void) => {
    listenState.listeners.set(name, cb);
    return Promise.resolve(() => listenState.listeners.delete(name));
  }),
}));

beforeEach(() => {
  listenState.listeners.clear();
});

const recapFor = (listened: number) => ({ totals: { listened_ms: listened } }) as unknown as Recap;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useRecap', () => {
  it('loads the recap with the local UTC offset and reports loading until it arrives', async () => {
    invokeMock.mockResolvedValueOnce(recapFor(10));
    const { result } = renderHook(() => useRecap({ kind: 'last_30_days' }));
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeNull();

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data?.totals.listened_ms).toBe(10);
    expect(invokeMock).toHaveBeenCalledWith('get_recap', {
      range: { kind: 'last_30_days' },
      utcOffsetMin: -new Date().getTimezoneOffset(),
    });
  });

  it('does not refetch when an equal range object is passed again', async () => {
    invokeMock.mockResolvedValue(recapFor(1));
    const { result, rerender } = renderHook(({ range }: { range: RecapRange }) => useRecap(range), {
      initialProps: { range: { kind: 'month', year: 2024, month: 3 } },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender({ range: { kind: 'month', year: 2024, month: 3 } });
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it('clears stale data when the range changes and ignores late responses', async () => {
    const slow = deferred<Recap>();
    invokeMock.mockResolvedValueOnce(recapFor(1)).mockReturnValueOnce(slow.promise).mockResolvedValueOnce(recapFor(3));
    const { result, rerender } = renderHook(({ range }: { range: RecapRange }) => useRecap(range), {
      initialProps: { range: { kind: 'last_7_days' } },
    });
    await waitFor(() => expect(result.current.data?.totals.listened_ms).toBe(1));

    rerender({ range: { kind: 'last_30_days' } });
    expect(result.current.data).toBeNull();
    expect(result.current.loading).toBe(true);

    rerender({ range: { kind: 'all_time' } });
    await waitFor(() => expect(result.current.data?.totals.listened_ms).toBe(3));
    // The response for the abandoned 30-day request arrives last and must not replace the newest.
    await act(async () => slow.resolve(recapFor(2)));
    expect(result.current.data?.totals.listened_ms).toBe(3);
  });

  it('puts a failure in state and recovers on reload', async () => {
    invokeMock.mockRejectedValueOnce(new Error('db locked')).mockResolvedValueOnce(recapFor(5));
    const { result } = renderHook(() => useRecap({ kind: 'all_time' }));
    await waitFor(() => expect(result.current.error).toBe('db locked'));
    expect(result.current.data).toBeNull();
    expect(result.current.loading).toBe(false);

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data?.totals.listened_ms).toBe(5));
    expect(result.current.error).toBeNull();
  });

  it('reloads automatically when library tags are refreshed', async () => {
    invokeMock.mockResolvedValueOnce(recapFor(10)).mockResolvedValueOnce(recapFor(25));
    const { result } = renderHook(() => useRecap({ kind: 'last_30_days' }));
    await waitFor(() => expect(result.current.data?.totals.listened_ms).toBe(10));

    act(() => {
      listenState.listeners.get('auralune://library-tags-refreshed')?.({ payload: 4 });
    });
    await waitFor(() => expect(result.current.data?.totals.listened_ms).toBe(25));
  });
});

describe('useTrackListeningStats', () => {
  it('does nothing without a track', () => {
    const { result } = renderHook(() => useTrackListeningStats(null));
    expect(result.current).toMatchObject({ data: null, loading: false, error: null });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('loads stats for a track and reloads for another one', async () => {
    invokeMock.mockResolvedValueOnce({ counted_plays: 4 }).mockResolvedValueOnce({ counted_plays: 9 });
    const { result, rerender } = renderHook(({ id }) => useTrackListeningStats(id), { initialProps: { id: 7 } });
    await waitFor(() => expect(result.current.data?.counted_plays).toBe(4));
    expect(invokeMock).toHaveBeenCalledWith('get_track_listening_stats', {
      trackId: 7,
      utcOffsetMin: -new Date().getTimezoneOffset(),
    });

    rerender({ id: 8 });
    expect(result.current.data).toBeNull();
    await waitFor(() => expect(result.current.data?.counted_plays).toBe(9));
  });

  it('shows the error message of a rejected call', async () => {
    invokeMock.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useTrackListeningStats(1));
    await waitFor(() => expect(result.current.error).toBe('boom'));
  });
});

describe('recap cache', () => {
  const range: RecapRange = { kind: 'all_time' };

  it('answers again at once until a play is recorded', async () => {
    invokeMock.mockResolvedValueOnce(recapFor(10)).mockResolvedValueOnce(recapFor(20));
    const first = renderHook(() => useRecap(range));
    await waitFor(() => expect(first.result.current.data?.totals.listened_ms).toBe(10));
    first.unmount();

    const second = renderHook(() => useRecap(range));
    expect(second.result.current).toMatchObject({ loading: false, data: { totals: { listened_ms: 10 } } });
    await act(async () => {});
    expect(invokeMock).toHaveBeenCalledTimes(1);
    second.unmount();

    clearRecapCache();
    const third = renderHook(() => useRecap(range));
    expect(third.result.current.loading).toBe(true);
    await waitFor(() => expect(third.result.current.data?.totals.listened_ms).toBe(20));
  });

  it('does not keep an answer that was asked for before a play was recorded', async () => {
    const slow = deferred<Recap>();
    invokeMock.mockReturnValueOnce(slow.promise);
    const asked = loadRecap(range);
    clearRecapCache();
    slow.resolve(recapFor(1));
    await asked;
    expect(cachedRecap(range)).toBeUndefined();
  });
});
