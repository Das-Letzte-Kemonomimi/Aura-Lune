import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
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

  it('initializes with default preference values', () => {
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

    expect(result.current.closeToTray).toBe(true);
    expect(result.current.autoFetchCoversBg).toBe(true);
    expect(result.current.listeningHistoryEnabled).toBe(true);
    expect(result.current.albumPlaybackMode).toBe('replace');
    expect(result.current.volumeOsdPosition).toBe('bottom-center');
    expect(result.current.instantVolume).toBe(true);
    expect(result.current.buttonGlowEnabled).toBe(true);
    expect(result.current.desktopNotificationsEnabled).toBe(true);
    expect(document.body.classList.contains('disable-button-glow')).toBe(false);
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

  it('persists listening history toggle and clears history via IPC', async () => {
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

    act(() => {
      result.current.setListeningHistoryEnabled(false);
    });
    expect(result.current.listeningHistoryEnabled).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
      key: 'listening_history_enabled',
      value: 'false',
    });

    await act(async () => {
      await result.current.handleClearListeningHistory();
    });
    expect(invokeMock).toHaveBeenCalledWith('clear_listening_history');
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.listeningHistoryCleared);
  });

  it('toggles body glow class and migrates legacy notification key', () => {
    localStorage.setItem('auralune_notifications_enabled', 'false');
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

    expect(result.current.desktopNotificationsEnabled).toBe(false);

    act(() => {
      result.current.setButtonGlowEnabled(false);
    });
    expect(document.body.classList.contains('disable-button-glow')).toBe(true);
    expect(localStorage.getItem('auralune_button_glow_enabled')).toBe('false');
  });

  it('surfaces errors when clearing listening history fails', async () => {
    invokeMock.mockRejectedValueOnce(new Error('db busy'));
    const { result } = renderHook(() => useAppPreferences({ showMessage, loc }));

    await act(async () => {
      await result.current.handleClearListeningHistory();
    });

    expect(showMessage).toHaveBeenCalledWith(`${loc.common.errorPrefix} db busy`);
  });
});
