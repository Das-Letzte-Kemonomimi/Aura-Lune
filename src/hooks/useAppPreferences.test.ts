import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useAppPreferences } from './useAppPreferences';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';

describe('useAppPreferences', () => {
  const loc = getTranslations('en');
  const showMessage = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    document.body.classList.remove('disable-button-glow');
    invokeMock.mockResolvedValue(null);
  });

  it('saves closeToTray and autoFetchCoversBg via set_app_setting', async () => {
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

    await act(async () => {
      await result.current.handleToggleCloseToTray(false);
    });
    expect(result.current.closeToTray).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
      key: 'close_to_tray',
      value: 'false',
    });
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.minimizeTrayOff);

    await act(async () => {
      await result.current.handleToggleAutoFetchCoversBg(false);
    });
    expect(result.current.autoFetchCoversBg).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
      key: 'auto_fetch_covers_bg',
      value: 'false',
    });
  });

  it('tells the backend at once how opened files join the queue', async () => {
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));
    await act(async () => result.current.setAlbumPlaybackMode('append'));
    expect(result.current.albumPlaybackMode).toBe('append');
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'album_playback_mode', value: 'append' });
  });

  it('persists the listening history toggle via IPC', () => {
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

    act(() => {
      void result.current.setListeningHistoryEnabled(false);
    });
    expect(result.current.listeningHistoryEnabled).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
      key: 'listening_history_enabled',
      value: 'false',
    });
  });

  it('persists desktop notifications toggle via set_app_setting and toggles body glow class', () => {
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

    act(() => {
      void result.current.setDesktopNotificationsEnabled(false);
    });
    expect(result.current.desktopNotificationsEnabled).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
      key: 'desktop_notifications_enabled',
      value: 'false',
    });

    act(() => {
      result.current.setButtonGlowEnabled(false);
    });
    expect(document.body.classList.contains('disable-button-glow')).toBe(true);
    expect(localStorage.getItem('auralune_button_glow_enabled')).toBe('false');
  });

  it('takes a switch back and says so when it could not be saved', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'set_app_setting') throw new Error('database is locked');
      return null;
    });
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

    await act(() => result.current.handleToggleCloseToTray(false));

    expect(result.current.closeToTray).toBe(true);
    expect(showMessage).toHaveBeenCalledTimes(1);
    expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('database is locked'), true);
  });

  describe.each([
    ['listening_history_enabled', 'listeningHistoryEnabled', 'auralune_recap_opt_in'],
    ['desktop_notifications_enabled', 'desktopNotificationsEnabled', 'auralune_desktop_notifications'],
    ['desktop_notifications_enabled', 'desktopNotificationsEnabled', 'auralune_notifications_enabled'],
  ] as const)('%s', (key, shown, legacyKey) => {
    it(`carries an old opt-out under ${legacyKey} over to the backend setting`, async () => {
      localStorage.setItem(legacyKey, 'false');
      const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

      await waitFor(() => expect(result.current[shown]).toBe(false));
      expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key, value: 'false' });
    });

    it('prefers the backend setting once it exists', async () => {
      localStorage.setItem(legacyKey, 'false');
      invokeMock.mockImplementation(async (command: string, args?: { key?: string }) =>
        command === 'get_app_setting' && args?.key === key ? 'true' : null,
      );
      const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

      await act(async () => {});
      expect(result.current[shown]).toBe(true);
      expect(invokeMock).not.toHaveBeenCalledWith('set_app_setting', { key, value: 'false' });
    });

    it('stays on when nothing was ever switched off', async () => {
      const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

      await act(async () => {});
      expect(result.current[shown]).toBe(true);
      expect(invokeMock).not.toHaveBeenCalledWith('set_app_setting', { key, value: 'false' });
    });
  });
});
