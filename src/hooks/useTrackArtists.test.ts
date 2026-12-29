// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { invokeMock } from '../test/ipcMock';
import { useTrackArtists } from './useTrackArtists';
import type { TrackArtist } from '../types/library';

const listeners = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return Promise.resolve(() => listeners.delete(name));
  }),
}));

const EF_ARTISTS: TrackArtist[] = [
  { id: 1, name: 'Yuuko', role: 'primary' },
  { id: 2, name: 'Kei', role: 'primary' },
  { id: 3, name: 'Miyako', role: 'primary' },
  { id: 4, name: 'Mizuki', role: 'primary' },
];

describe('useTrackArtists', () => {
  it('returns an empty list and skips IPC when trackId is missing', () => {
    const { result } = renderHook(() => useTrackArtists(null));
    expect(result.current).toEqual([]);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('loads credited artists for the track and clears stale credits when switching tracks', async () => {
    let resolveSecond!: (value: TrackArtist[]) => void;
    invokeMock
      .mockResolvedValueOnce(EF_ARTISTS)
      .mockImplementationOnce(
        () => new Promise<TrackArtist[]>((resolve) => { resolveSecond = resolve; }),
      );

    const { result, rerender } = renderHook(({ id }) => useTrackArtists(id), { initialProps: { id: 10 as number | null } });
    await waitFor(() => expect(result.current).toEqual(EF_ARTISTS));
    expect(invokeMock).toHaveBeenCalledWith('get_track_artists', { trackId: 10 });

    rerender({ id: 11 });
    expect(result.current).toEqual([]);

    const nextArtists: TrackArtist[] = [{ id: 5, name: 'In Extremo', role: 'primary' }];
    resolveSecond(nextArtists);
    await waitFor(() => expect(result.current).toEqual(nextArtists));
  });

  it('reloads the credits after the library was regrouped', async () => {
    // A file opened with the app gets its credits a moment after it starts to play.
    invokeMock.mockResolvedValueOnce([]).mockResolvedValueOnce(EF_ARTISTS);

    const { result } = renderHook(() => useTrackArtists(10));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));

    act(() => listeners.get('auralune://library-tags-refreshed')?.({ payload: 1 }));

    await waitFor(() => expect(result.current).toEqual(EF_ARTISTS));
  });

  it('returns an empty list when the IPC call fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    invokeMock.mockRejectedValueOnce(new Error('db unavailable'));

    const { result } = renderHook(() => useTrackArtists(7));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_track_artists', { trackId: 7 }));
    expect(result.current).toEqual([]);
    warn.mockRestore();
  });
});
