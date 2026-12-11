import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { useKaraokeVocals } from './useKaraokeVocals';

const eventHandlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, cb: (e: { payload: unknown }) => void) => {
    eventHandlers.set(name, cb);
    return Promise.resolve(() => eventHandlers.delete(name));
  }),
}));

describe('useKaraokeVocals', () => {
  const withStems = () =>
    invokeMock.mockImplementation((cmd: string) =>
      Promise.resolve(
        {
          get_status: { is_stems_active: true, current_track: { track_id: 7 } },
          get_stem_mixer_state: { enabled: true, karaoke_mode: false },
        }[cmd],
      ),
    );
  const mixes = () =>
    invokeMock.mock.calls.filter(([c]) => c === 'set_stem_mixer_state').map(([, a]) => a.statePayload.karaoke_mode);

  it('leaves the sound alone while karaoke is off', () => {
    const { result } = renderHook(() => useKaraokeVocals(false, 7));
    expect(result.current).toBe('off');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('mutes when switched on and restores when switched off', async () => {
    withStems();
    const { result, rerender } = renderHook(({ on }) => useKaraokeVocals(on, 7), { initialProps: { on: true } });
    await waitFor(() => expect(result.current).toBe('muted'));
    rerender({ on: false });
    await waitFor(() => expect(mixes()).toEqual([true, false]));
    expect(result.current).toBe('off');
  });

  it('restores when Big Screen closes', async () => {
    withStems();
    const { result, unmount } = renderHook(() => useKaraokeVocals(true, 7));
    await waitFor(() => expect(result.current).toBe('muted'));
    unmount();
    await waitFor(() => expect(mixes()).toEqual([true, false]));
  });

  it('tries again when a Stem Project for the song is finished', async () => {
    let projects: unknown[] = [];
    const channels = [{ id: 'vocals', mute: false, solo: false }];
    invokeMock.mockImplementation((cmd: string) =>
      Promise.resolve(
        {
          get_status: { is_stems_active: false, current_track: { track_id: 7 } },
          list_stem_projects: projects,
        }[cmd],
      ),
    );
    const { result } = renderHook(() => useKaraokeVocals(true, 7));
    await waitFor(() => expect(result.current).toBe('unavailable'));

    projects = [{ id: 3, track_id: 7, status: 'ready', channels }];
    act(() => eventHandlers.get('auralune://stem-project-progress')?.({ payload: { project_id: 3, status: 'ready' } }));

    await waitFor(() => expect(result.current).toBe('muted'));
  });

  it('says vocals are unavailable for something that is not in the library', async () => {
    const { result } = renderHook(() => useKaraokeVocals(true, null));
    await waitFor(() => expect(result.current).toBe('unavailable'));
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
