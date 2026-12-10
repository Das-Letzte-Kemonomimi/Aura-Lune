import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { TrackRecord } from '../types/library';
import type { SmartPlaylist, SmartRules } from '../types/smartPlaylist';
import { savedSmartFilter, useSmartPlaylists } from './useSmartPlaylists';

const rules: SmartRules = {
  match_mode: 'all',
  rules: [{ field: 'rating', op: 'at_least', value: 4 }],
  sort: null,
  limit: null,
};
const saved: SmartPlaylist = { id: 7, name: 'Best', rules };

describe('useSmartPlaylists', () => {
  const loc = getTranslations('en');
  const onSelect = vi.fn();
  const showMessage = vi.fn();
  const tracks: TrackRecord[] = [];

  beforeEach(() => {
    onSelect.mockReset();
    showMessage.mockReset();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'list_smart_playlists') return [saved];
      if (command === 'match_smart_playlist') return [3, 1];
      if (command === 'save_smart_playlist') return 8;
      return undefined;
    });
  });

  const render = (filter: string) =>
    renderHook(
      (props: { filter: string; tracks: TrackRecord[] }) =>
        useSmartPlaylists({ ...props, onSelect, showMessage, loc }),
      { initialProps: { filter, tracks } },
    );

  it('loads the saved playlists and matches nothing while none is open', async () => {
    const { result } = render('all');
    await waitFor(() => expect(result.current.playlists).toEqual([saved]));
    expect(result.current.rank).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith('match_smart_playlist', expect.anything());
  });

  it('ranks the tracks of the open playlist and matches again when the library changes', async () => {
    const { result, rerender } = render(savedSmartFilter(7));
    await waitFor(() => expect(result.current.rank?.size).toBe(2));
    expect([...result.current.rank!]).toEqual([[3, 0], [1, 1]]);
    expect(result.current.active).toEqual(saved);

    invokeMock.mockClear();
    rerender({ filter: savedSmartFilter(7), tracks: [] });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('match_smart_playlist', { rules }));
  });

  it('saves a playlist and opens it', async () => {
    const { result } = render('all');
    act(() => result.current.openNew());
    let ok = false;
    await act(async () => {
      ok = await result.current.save(null, 'Fresh', rules);
    });
    expect(ok).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('save_smart_playlist', { id: null, name: 'Fresh', rules });
    expect(onSelect).toHaveBeenCalledWith(8);
    expect(result.current.draft).toBeNull();
  });

  it('keeps the editor open when saving fails', async () => {
    const { result } = render('all');
    act(() => result.current.openNew());
    invokeMock.mockRejectedValueOnce({ code: 'validation', message: 'name taken' });
    let ok = true;
    await act(async () => {
      ok = await result.current.save(null, 'Best', rules);
    });
    expect(ok).toBe(false);
    expect(result.current.draft).not.toBeNull();
    expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('name taken'), true);
  });

  it('goes back to all tracks when the open playlist is deleted', async () => {
    const { result } = render(savedSmartFilter(7));
    await waitFor(() => expect(result.current.active).not.toBeNull());
    await act(async () => {
      await result.current.remove(7, 'Best');
    });
    expect(invokeMock).toHaveBeenCalledWith('delete_smart_playlist', { id: 7 });
    expect(onSelect).toHaveBeenCalledWith(null);
  });
});
