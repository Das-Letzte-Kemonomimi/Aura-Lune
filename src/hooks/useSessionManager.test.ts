import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup, waitFor } from '@testing-library/react';
import { useSessionManager } from './useSessionManager';
import { getTranslations } from '../i18n';
import { invokeMock as mockInvoke } from '../test/ipcMock';

describe('useSessionManager hook', () => {
  const loc = getTranslations('en');
  const showMessage = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockInvoke.mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
  });

  it('defaults restoreSessionOnStartup to true and hydrates from SQLite', async () => {
    mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'get_app_setting' && (args as { key: string }).key === 'restore_session_on_startup') {
        return 'false';
      }
      return null;
    });

    const { result } = renderHook(() => useSessionManager({ showMessage, loc }));
    expect(result.current.restoreSessionOnStartup).toBe(true);

    await waitFor(() => expect(result.current.restoreSessionOnStartup).toBe(false));
    expect(mockInvoke).not.toHaveBeenCalledWith('set_dsp_params', expect.anything());
    expect(mockInvoke).not.toHaveBeenCalledWith('set_equalizer_params', expect.anything());
  });

  it('toggles restoreSessionOnStartup in SQLite without writing localStorage shadows', async () => {
    const { result } = renderHook(() => useSessionManager({ showMessage, loc }));
    await act(async () => {});

    await act(async () => {
      await result.current.handleToggleRestoreSessionOnStartup();
    });

    expect(result.current.restoreSessionOnStartup).toBe(false);
    expect(localStorage.getItem('auralune_restore_session_on_startup')).toBeNull();
    expect(localStorage.getItem('auralune_playback_session')).toBeNull();
    expect(mockInvoke).toHaveBeenCalledWith('set_app_setting', {
      key: 'restore_session_on_startup',
      value: 'false',
    });
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.restoreSessionMsgOff);
  });
});
