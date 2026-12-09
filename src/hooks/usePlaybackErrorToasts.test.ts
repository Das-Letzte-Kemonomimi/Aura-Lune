import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (event: { payload: unknown }) => void) => {
    listeners.set(name, cb);
    return () => listeners.delete(name);
  }),
}));

import { PLAYBACK_ERROR_EVENT, usePlaybackErrorToasts } from './usePlaybackErrorToasts';
import { TOOL_MISSING_EVENT } from '../api/ipc';

describe('usePlaybackErrorToasts', () => {
  beforeEach(() => listeners.clear());

  it('shows backend playback errors as error toasts', async () => {
    const showMessage = vi.fn();
    renderHook(() => usePlaybackErrorToasts(showMessage));
    await vi.waitFor(() => expect(listeners.has(PLAYBACK_ERROR_EVENT)).toBe(true));

    listeners.get(PLAYBACK_ERROR_EVENT)?.({ payload: { message: 'Decoder failed' } });

    expect(showMessage).toHaveBeenCalledWith('Decoder failed', true);
  });

  it('routes a missing-tool error to the External tools prompt instead of a plain toast', async () => {
    const showMessage = vi.fn();
    const announced = vi.fn();
    const listener = (event: Event) => announced((event as CustomEvent<string>).detail);
    window.addEventListener(TOOL_MISSING_EVENT, listener);
    renderHook(() => usePlaybackErrorToasts(showMessage));
    await vi.waitFor(() => expect(listeners.has(PLAYBACK_ERROR_EVENT)).toBe(true));

    listeners.get(PLAYBACK_ERROR_EVENT)?.({ payload: { message: 'yt-dlp is not installed.', code: 'tool_missing' } });

    window.removeEventListener(TOOL_MISSING_EVENT, listener);
    expect(announced).toHaveBeenCalledWith('yt-dlp is not installed.');
    expect(showMessage).not.toHaveBeenCalled();
  });
});
