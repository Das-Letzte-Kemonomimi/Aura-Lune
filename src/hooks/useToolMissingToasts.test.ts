import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import en from '../locales/en.json';
import type { Translations } from '../i18n';
import { invoke } from '../api/ipc';
import { OPEN_SETTINGS_EVENT } from '../state/settingsNavigation';
import { invokeMock } from '../test/ipcMock';
import type { ToastAction } from './useToasts';
import { useToolMissingToasts } from './useToolMissingToasts';

const loc = en as unknown as Translations;

describe('useToolMissingToasts', () => {
  it('turns any command failing with tool_missing into a toast that opens External tools', async () => {
    const showMessage = vi.fn<(text: string, isError?: boolean, action?: ToastAction) => void>();
    renderHook(() => useToolMissingToasts(showMessage, loc));

    invokeMock.mockRejectedValueOnce({ code: 'tool_missing', message: 'yt-dlp is not installed.' });
    await act(async () => {
      await invoke('ytdlp_enqueue', { request: { url: 'https://example.com' } }).catch(() => undefined);
    });

    expect(showMessage).toHaveBeenCalledTimes(1);
    const [text, isError, action] = showMessage.mock.calls[0];
    expect(text).toBe('yt-dlp is not installed.');
    expect(isError).toBe(true);
    expect(action?.label).toBe(loc.tools.openSettings);

    const opened = vi.fn();
    const listener = (event: Event) => opened((event as CustomEvent<string>).detail);
    window.addEventListener(OPEN_SETTINGS_EVENT, listener);
    action?.onClick();
    window.removeEventListener(OPEN_SETTINGS_EVENT, listener);
    expect(opened).toHaveBeenCalledWith('tools');
  });

  it('leaves other command errors to their callers', async () => {
    const showMessage = vi.fn();
    renderHook(() => useToolMissingToasts(showMessage, loc));

    invokeMock.mockRejectedValueOnce({ code: 'network', message: 'offline' });
    await act(async () => {
      await invoke('tools_install', { tool: 'yt_dlp' }).catch(() => undefined);
    });

    expect(showMessage).not.toHaveBeenCalled();
  });
});
