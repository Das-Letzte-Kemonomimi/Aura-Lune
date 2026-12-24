import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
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

  beforeEach(() => {
    onSelect.mockReset();
    showMessage.mockReset();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'list_smart_playlists') return [saved];
      if (command === 'count_smart_playlist_matches') return 2;
      if (command === 'save_smart_playlist') return 8;
      return undefined;
    });
  });

  const render = (filter: string) => renderHook(() => useSmartPlaylists({ filter, onSelect, showMessage, loc }));

  it('finds the open playlist among the saved ones', async () => {
    const { result } = render(savedSmartFilter(7));
    await waitFor(() => expect(result.current.active).toEqual(saved));
  });

  it('counts what unsaved rules pick', async () => {
    const { result } = render('all');
    expect(await result.current.countMatches(rules)).toBe(2);
    expect(invokeMock).toHaveBeenCalledWith('count_smart_playlist_matches', { rules });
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
