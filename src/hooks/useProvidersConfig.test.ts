import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { useProvidersConfig } from './useProvidersConfig';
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

  it('loads yt-dlp status and supports updating and resetting managed binary', async () => {
    const bundledStatus = {
      source: 'bundled',
      available: true,
      version: '2026.01.01',
      executable_path: '/app/bin/yt-dlp',
      has_managed_override: false,
      js_runtime: 'node',
    };
    const managedStatus = {
      source: 'managed',
      available: true,
      version: '2026.04.01',
      executable_path: '/data/bin/yt-dlp',
      has_managed_override: true,
      js_runtime: 'node',
    };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'search_get_cache_stats') {
        return { cache_enabled: true, max_mb: 2048, used_bytes: 0, cached_tracks: 0 };
      }
      if (cmd === 'search_get_ytdlp_status') return bundledStatus;
      if (cmd === 'search_update_ytdlp') return managedStatus;
      if (cmd === 'search_reset_ytdlp') return bundledStatus;
      return null;
    });

    const { result } = renderHook(() => useProvidersConfig());
    await waitFor(() => expect(result.current.ytdlpStatus?.version).toBe('2026.01.01'));

    await act(async () => {
      await result.current.updateYtDlp();
    });
    expect(invokeMock).toHaveBeenCalledWith('search_update_ytdlp');
    expect(result.current.ytdlpStatus?.source).toBe('managed');
    expect(result.current.ytdlpStatus?.has_managed_override).toBe(true);

    await act(async () => {
      await result.current.resetYtDlp();
    });
    expect(invokeMock).toHaveBeenCalledWith('search_reset_ytdlp');
    expect(result.current.ytdlpStatus?.source).toBe('bundled');
  });
});
