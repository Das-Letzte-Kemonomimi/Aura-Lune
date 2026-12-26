import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useUpdateManager } from './useUpdateManager';
import { invokeMock } from '../test/ipcMock';
import type { BuildInfo, UpdateInfo } from '../types/updates';

type Listener = (event: { payload: unknown }) => void;
const listeners = vi.hoisted(() => new Map<string, Listener>());

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, cb: Listener) => {
    listeners.set(name, cb);
    return Promise.resolve(() => listeners.delete(name));
  }),
}));

const build: BuildInfo = {
  version: '2.7.0',
  commit: 'a'.repeat(40),
  commit_short: 'aaaaaaa',
  channel: 'stable',
  install_kind: 'app_image_managed',
};

function updateInfo(overrides: Partial<UpdateInfo> = {}): UpdateInfo {
  return {
    available: true,
    channel: 'stable',
    current_version: '2.7.0',
    current_commit: build.commit,
    latest_version: '2.8.0',
    latest_commit: null,
    release_url: 'https://github.com/x/y/releases/tag/v2.8.0',
    release_notes: null,
    asset: null,
    install_kind: 'app_image_managed',
    can_install: true,
    checked_at: 1000,
    ...overrides,
  };
}

function mockBackend(settings: Record<string, string | null> = {}) {
  invokeMock.mockImplementation(async (cmd: string, args?: { key?: string }) => {
    if (cmd === 'get_build_info') return build;
    if (cmd === 'get_cached_update_info') return null;
    if (cmd === 'get_app_setting') return settings[args?.key ?? ''] ?? null;
    return undefined;
  });
}

describe('useUpdateManager', () => {
  beforeEach(() => {
    listeners.clear();
  });

  it('loads build info and shows the badge when the backend announces an update', async () => {
    mockBackend();
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(result.current.buildInfo).toEqual(build));
    expect(result.current.hasUpdate).toBe(false);

    await waitFor(() => expect(listeners.has('auralune://update-checked')).toBe(true));
    act(() => listeners.get('auralune://update-checked')!({ payload: updateInfo() }));
    expect(result.current.info?.latest_version).toBe('2.8.0');
    expect(result.current.hasUpdate).toBe(true);
  });

  it('refreshes the last check time when the background check finds nothing new', async () => {
    mockBackend();
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(listeners.has('auralune://update-checked')).toBe(true));
    act(() => listeners.get('auralune://update-checked')!({ payload: updateInfo({ available: false, checked_at: 2000 }) }));
    expect(result.current.info?.checked_at).toBe(2000);
    expect(result.current.hasUpdate).toBe(false);
  });

  it('hides the badge for a skipped version and stores the choice', async () => {
    mockBackend({ update_skipped_version: '2.8.0' });
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(listeners.has('auralune://update-checked')).toBe(true));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_app_setting', { key: 'update_skipped_version' }));
    act(() => listeners.get('auralune://update-checked')!({ payload: updateInfo() }));
    await waitFor(() => expect(result.current.isSkipped).toBe(true));
    expect(result.current.hasUpdate).toBe(false);

    act(() => listeners.get('auralune://update-checked')!({ payload: updateInfo({ latest_version: '2.9.0' }) }));
    expect(result.current.hasUpdate).toBe(true);

    await act(() => result.current.skip());
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
      key: 'update_skipped_version',
      value: '2.9.0',
    });
    expect(result.current.hasUpdate).toBe(false);
  });

  it('checkNow forces a check and reports errors', async () => {
    mockBackend();
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(result.current.buildInfo).not.toBeNull());

    invokeMock.mockImplementationOnce(async () => updateInfo({ available: false }));
    await act(() => result.current.checkNow());
    expect(invokeMock).toHaveBeenCalledWith('check_for_update', { force: true });
    expect(result.current.info?.available).toBe(false);
    expect(result.current.error).toBeNull();

    invokeMock.mockRejectedValueOnce(new Error('offline'));
    await act(() => result.current.checkNow());
    expect(result.current.error).toContain('offline');
  });

  it('install marks the update as installed and keeps the badge until restart', async () => {
    mockBackend();
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(result.current.buildInfo).not.toBeNull());

    await act(() => result.current.install());
    expect(invokeMock).toHaveBeenCalledWith('install_update');
    expect(result.current.installed).toBe(true);
    expect(result.current.hasUpdate).toBe(true);

    await act(() => result.current.restart());
    expect(invokeMock).toHaveBeenCalledWith('restart_after_update');
  });

  it('goes back to the previous version, and forgets it when that fails', async () => {
    mockBackend();
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(result.current.buildInfo).not.toBeNull());

    invokeMock.mockResolvedValueOnce({ version: '2.6.0' });
    await act(async () => expect(await result.current.findPrevious()).toBe('2.6.0'));
    expect(invokeMock).toHaveBeenCalledWith('find_previous_version');

    invokeMock.mockRejectedValueOnce(new Error('offline'));
    await act(() => result.current.installPrevious('2.6.0'));
    expect(invokeMock).toHaveBeenCalledWith('install_previous_version', { version: '2.6.0' });
    expect(result.current.error).toContain('offline');
    expect(result.current.previousVersion).toBeNull();
    expect(result.current.installed).toBe(false);

    await act(() => result.current.installPrevious('2.6.0'));
    expect(result.current.previousVersion).toBe('2.6.0');
    expect(result.current.installed).toBe(true);
  });

  it('runs one installation at a time', async () => {
    mockBackend();
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(result.current.buildInfo).not.toBeNull());

    let finish = () => {};
    invokeMock.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    act(() => void result.current.install());
    await act(() => result.current.installPrevious('2.6.0'));
    expect(invokeMock).not.toHaveBeenCalledWith('install_previous_version', { version: '2.6.0' });
    expect(result.current.installing).toBe(true);
    expect(result.current.previousVersion).toBeNull();

    await act(async () => finish());
    expect(result.current.installed).toBe(true);
  });

  it('tells a missing older version from a failed search', async () => {
    mockBackend();
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(result.current.buildInfo).not.toBeNull());

    invokeMock.mockResolvedValueOnce(null);
    await act(async () => expect(await result.current.findPrevious()).toBeNull());
    invokeMock.mockRejectedValueOnce(new Error('offline'));
    await act(async () => expect(await result.current.findPrevious()).toBeUndefined());
    expect(result.current.error).toContain('offline');
  });

  it('persists the automatic check toggle', async () => {
    mockBackend({ update_check_enabled: 'false' });
    const { result } = renderHook(() => useUpdateManager());
    await waitFor(() => expect(result.current.autoCheckEnabled).toBe(false));
    await act(() => result.current.setAutoCheck(true));
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'update_check_enabled', value: 'true' });
    expect(result.current.autoCheckEnabled).toBe(true);
  });
});
