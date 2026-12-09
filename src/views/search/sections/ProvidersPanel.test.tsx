import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../locales/en.json';
import type { Translations } from '../../../i18n';
import type { ProviderStatus } from '../../../types/integrations';
import { ProvidersPanel } from './ProvidersPanel';

const loc = en as unknown as Translations;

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

const NAVIDROME_SIGNED_IN: ProviderStatus = {
  id: 'navidrome',
  display_name: 'Navidrome',
  description: 'Subsonic server',
  is_default: false,
  is_active: false,
  is_enabled: true,
  capabilities: {
    supports_guest: false,
    supports_sign_in: true,
    requires_account: true,
    supports_browse: true,
    supports_collections: true,
    supports_user_library: true,
    supports_seek: true,
    auth_kinds: ['server_credentials'],
  },
  auth_status: { kind: 'signed_in', account_label: 'alice @ https://nav.example.com' },
  limitation: null,
};

const JELLYFIN_OUT: ProviderStatus = {
  id: 'jellyfin',
  display_name: 'Jellyfin',
  description: 'Jellyfin server',
  is_default: false,
  is_active: false,
  is_enabled: true,
  capabilities: {
    supports_guest: false,
    supports_sign_in: true,
    requires_account: true,
    supports_browse: true,
    supports_collections: true,
    supports_user_library: true,
    supports_seek: true,
    auth_kinds: ['server_credentials'],
  },
  auth_status: { kind: 'signed_out' },
  limitation: null,
};

describe('ProvidersPanel', () => {
  afterEach(() => {
    cleanup();
  });

  it('opens default browser and completes sign-in cleanly via Complete sign-in button', async () => {
    const onOpenYouTubeBrowserAuth = vi.fn().mockResolvedValue(true);
    const onImportYouTubeBrowserCookies = vi.fn().mockResolvedValue(true);
    const onToggleProviderEnabled = vi.fn().mockResolvedValue([]);

    render(
      <ProvidersPanel
        loc={loc}
        providers={[YT_GUEST]}
        activeProvider={YT_GUEST}
        isSubmitting={false}
        authError={null}
        onClearError={vi.fn()}
        onToggleProviderEnabled={onToggleProviderEnabled}
        onSignInYouTube={vi.fn().mockResolvedValue(true)}
        onOpenYouTubeBrowserAuth={onOpenYouTubeBrowserAuth}
        onImportYouTubeBrowserCookies={onImportYouTubeBrowserCookies}
        onConfigureNavidrome={vi.fn().mockResolvedValue(true)}
        onSignOutProvider={vi.fn().mockResolvedValue(true)}
        onSwitchToGuestMode={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const enableSwitch = screen.getByRole('switch', {
      name: 'Enable YouTube Music',
    }) as HTMLInputElement;
    expect(enableSwitch.checked).toBe(true);
    fireEvent.click(enableSwitch);
    await waitFor(() =>
      expect(onToggleProviderEnabled).toHaveBeenCalledWith('youtube', false),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const openBtn = screen.getByRole('button', { name: 'Sign in in browser' });
    fireEvent.click(openBtn);

    await waitFor(() => expect(onOpenYouTubeBrowserAuth).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Waiting for Google sign-in...')).toBeTruthy();
    const completeBtn = screen.getByRole('button', { name: 'Complete sign-in' });

    fireEvent.click(completeBtn);
    await waitFor(() => expect(onImportYouTubeBrowserCookies).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Complete sign-in' })).toBeNull(),
    );
  });

  it('auto-imports browser cookies when returning focus to Auralune after opening browser sign-in', async () => {
    const onOpenYouTubeBrowserAuth = vi.fn().mockResolvedValue(true);
    const onImportYouTubeBrowserCookies = vi.fn().mockResolvedValue(true);

    render(
      <ProvidersPanel
        loc={loc}
        providers={[YT_GUEST]}
        activeProvider={YT_GUEST}
        isSubmitting={false}
        authError={null}
        onClearError={vi.fn()}
        onToggleProviderEnabled={vi.fn().mockResolvedValue([])}
        onSignInYouTube={vi.fn().mockResolvedValue(true)}
        onOpenYouTubeBrowserAuth={onOpenYouTubeBrowserAuth}
        onImportYouTubeBrowserCookies={onImportYouTubeBrowserCookies}
        onConfigureNavidrome={vi.fn().mockResolvedValue(true)}
        onSignOutProvider={vi.fn().mockResolvedValue(true)}
        onSwitchToGuestMode={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in in browser' }));
    await waitFor(() => expect(screen.getByText('Waiting for Google sign-in...')).toBeTruthy());

    fireEvent(window, new Event('focus'));
    await waitFor(() =>
      expect(onImportYouTubeBrowserCookies).toHaveBeenCalledWith({ quietNoSession: true }),
    );
  });

  it('isolates self-hosted credentials forms per provider without leaking Navidrome hints into Jellyfin', () => {
    render(
      <ProvidersPanel
        loc={loc}
        providers={[YT_GUEST, NAVIDROME_SIGNED_IN, JELLYFIN_OUT]}
        activeProvider={YT_GUEST}
        isSubmitting={false}
        authError={null}
        onClearError={vi.fn()}
        onToggleProviderEnabled={vi.fn().mockResolvedValue([])}
        onSignInYouTube={vi.fn().mockResolvedValue(true)}
        onConfigureNavidrome={vi.fn().mockResolvedValue(true)}
        onConfigureJellyfin={vi.fn().mockResolvedValue(true)}
        onSignOutProvider={vi.fn().mockResolvedValue(true)}
        onSwitchToGuestMode={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const configureButtons = screen.getAllByRole('button', { name: 'Configure' });
    fireEvent.click(configureButtons[0]);

    const navUrlInput = screen.getByLabelText('Server URL') as HTMLInputElement;
    const navUserInput = screen.getByLabelText('Username') as HTMLInputElement;
    expect(navUrlInput.value).toBe('https://nav.example.com');
    expect(navUserInput.value).toBe('alice');

    fireEvent.click(configureButtons[1]);

    const jfUrlInput = screen.getByLabelText('Server URL') as HTMLInputElement;
    const jfUserInput = screen.getByLabelText('Username') as HTMLInputElement;
    expect(jfUrlInput.value).toBe('');
    expect(jfUserInput.value).toBe('');
  });

  it('renders yt-dlp status and update/reset controls inside the YouTube card', () => {
    const onUpdateYtdlp = vi.fn().mockResolvedValue(undefined);
    const onResetYtdlp = vi.fn().mockResolvedValue(undefined);

    render(
      <ProvidersPanel
        loc={loc}
        providers={[YT_GUEST]}
        activeProvider={YT_GUEST}
        toolsStatus={{
          yt_dlp: {
            id: 'yt_dlp',
            source: 'managed',
            available: true,
            version: '2026.04.01',
            executable_path: '/home/user/.local/share/auralune/bin/yt-dlp',
            has_managed_copy: true,
            meets_min_version: true,
            update_available: false,
          },
          deno: {
            id: 'deno',
            source: 'missing',
            available: false,
            version: null,
            executable_path: null,
            has_managed_copy: false,
            meets_min_version: false,
            update_available: false,
          },
          js_runtime: { name: 'deno', path: '/usr/bin/deno' },
          auto_update: true,
          last_update_check_ms: null,
        }}
        isSubmitting={false}
        authError={null}
        onClearError={vi.fn()}
        onToggleProviderEnabled={vi.fn().mockResolvedValue([])}
        onSignInYouTube={vi.fn().mockResolvedValue(true)}
        onConfigureNavidrome={vi.fn().mockResolvedValue(true)}
        onSignOutProvider={vi.fn().mockResolvedValue(true)}
        onSwitchToGuestMode={vi.fn().mockResolvedValue(undefined)}
        onUpdateYtdlp={onUpdateYtdlp}
        onResetYtdlp={onResetYtdlp}
      />,
    );

    expect(screen.getByText('Managed update · 2026.04.01')).toBeTruthy();
    expect(screen.getByText('JS runtime: deno')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Update yt-dlp' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use default' }));
    expect(onUpdateYtdlp).toHaveBeenCalledTimes(1);
    expect(onResetYtdlp).toHaveBeenCalledTimes(1);
  });
});
