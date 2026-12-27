import { cleanup, act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { notifyProvidersChanged, useProvidersConfig } from './useProvidersConfig';
import { toolsStatus } from '../test/toolsFixtures';
import type { ProviderStatus } from '../types/integrations';

const YT_GUEST: ProviderStatus = {
  id: 'youtube',
  display_name: 'YouTube Music',
  description: 'Free streaming',
  is_default: true,
  is_active: true,
  is_enabled: true,
  capabilities: {
    supports_guest: true,
    supports_sign_in: true,
    requires_account: false,
    supports_browse: true,
    supports_collections: true,
    supports_user_library: true,
    supports_seek: true,
    auth_kinds: ['guest', 'cookie_session'],
  },
  auth_status: { kind: 'guest', label: 'youtube-guest' },
  limitation: null,
};

const YT_DISABLED: ProviderStatus = {
  ...YT_GUEST,
  is_active: false,
  is_enabled: false,
};

// Mounted hooks share the provider store, so each test unmounts its own.
afterEach(cleanup);

describe('useProvidersConfig', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('skips initial IPC calls when disabled and loads once enabled', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'search_get_cache_stats') {
        return { cache_enabled: true, max_mb: 2048, used_bytes: 0, cached_tracks: 0 };
      }
      return null;
    });

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useProvidersConfig({ enabled }),
      { initialProps: { enabled: false } },
    );

    expect(invokeMock).not.toHaveBeenCalled();
    expect(result.current.isLoadingProviders).toBe(false);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.providers).toHaveLength(1));
    expect(invokeMock).toHaveBeenCalledWith('search_providers_list');
    expect(invokeMock).toHaveBeenCalledWith('search_get_cache_stats');
  });

  it('re-enables youtube if disabled before switching to guest mode', async () => {
    const calls: string[] = [];
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      calls.push(cmd);
      if (cmd === 'search_providers_list') return [YT_DISABLED];
      if (cmd === 'search_get_cache_stats') {
        return { cache_enabled: true, max_mb: 2048, used_bytes: 0, cached_tracks: 0 };
      }
      if (cmd === 'search_set_provider_enabled') {
        expect(args).toEqual({ providerId: 'youtube', enabled: true });
        return [YT_GUEST];
      }
      if (cmd === 'search_set_active_provider') {
        expect(args).toEqual({ providerId: 'youtube' });
        return YT_GUEST;
      }
      return null;
    });

    const { result } = renderHook(() => useProvidersConfig());
    await waitFor(() => expect(result.current.providers).toHaveLength(1));

    await act(async () => {
      await result.current.switchToGuestMode();
    });

    expect(calls).toContain('search_set_provider_enabled');
    expect(calls).toContain('search_set_active_provider');
    expect(result.current.activeProvider?.id).toBe('youtube');
  });

  it('keeps the error when the sign-out for guest mode is refused', async () => {
    const signedIn: ProviderStatus = { ...YT_GUEST, auth_status: { kind: 'signed_in', account_label: 'Ada' } };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [signedIn];
      if (cmd === 'search_provider_sign_out') throw new Error('Unlock the keyring');
      if (cmd === 'search_set_active_provider') return signedIn;
      return null;
    });
    const { result } = renderHook(() => useProvidersConfig());
    await waitFor(() => expect(result.current.providers).toHaveLength(1));

    await act(() => result.current.switchToGuestMode());

    expect(result.current.authError).toContain('Unlock the keyring');
  });

  it('loads the tools status and refreshes it when External tools changes something', async () => {
    let current = toolsStatus('system', 'system');
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'search_get_cache_stats') {
        return { cache_enabled: true, max_mb: 2048, used_bytes: 0, cached_tracks: 0 };
      }
      if (cmd === 'tools_get_status') return current;
      return null;
    });

    const { result } = renderHook(() => useProvidersConfig());
    await waitFor(() => expect(result.current.toolsStatus?.yt_dlp.source).toBe('system'));

    current = toolsStatus('managed', 'managed');
    act(() => notifyProvidersChanged(0));
    await waitFor(() => expect(result.current.toolsStatus?.yt_dlp.source).toBe('managed'));
  });

  it('loads the stored YouTube quality and saves a new one', async () => {
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'get_app_setting' && args?.key === 'youtube_stream_quality') return 'data_saver';
      return null;
    });

    const { result } = renderHook(() => useProvidersConfig());
    await waitFor(() => expect(result.current.youtubeQuality).toBe('data_saver'));

    let saved = false;
    await act(async () => {
      saved = await result.current.updateYouTubeQuality('balanced');
    });
    expect(saved).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('search_set_youtube_quality', { quality: 'balanced' });
    expect(result.current.youtubeQuality).toBe('balanced');
  });

  it('keeps the previous YouTube quality and reports the error when saving fails', async () => {
    const messages: string[] = [];
    const showMessage = (msg: string) => {
      messages.push(msg);
    };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'search_set_youtube_quality') throw new Error('database is locked');
      return null;
    });

    const { result } = renderHook(() => useProvidersConfig({ showMessage }));
    await waitFor(() => expect(result.current.providers).toHaveLength(1));
    expect(result.current.youtubeQuality).toBe('best');

    await act(async () => {
      await result.current.updateYouTubeQuality('data_saver');
    });
    expect(result.current.youtubeQuality).toBe('best');
    expect(messages).toEqual(['database is locked']);
  });
});

describe('useProvidersConfig cached data', () => {
  it('lists the providers without waiting for the slow tools check', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'tools_get_status') return new Promise(() => {});
      return null;
    });

    const { result } = renderHook(() => useProvidersConfig());
    await waitFor(() => expect(result.current.providers).toHaveLength(1));
    expect(result.current.toolsStatus).toBeNull();
  });

  it('has the data on the first render after a remount', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'tools_get_status') return toolsStatus('system', 'system');
      return null;
    });

    const first = renderHook(() => useProvidersConfig());
    await waitFor(() => expect(first.result.current.toolsStatus).not.toBeNull());
    first.unmount();

    invokeMock.mockImplementation(() => new Promise(() => {}));
    const second = renderHook(() => useProvidersConfig());
    expect(second.result.current.hasLoadedProviders).toBe(true);
    expect(second.result.current.activeProvider?.id).toBe('youtube');
    expect(second.result.current.toolsStatus?.yt_dlp.source).toBe('system');
  });
});
