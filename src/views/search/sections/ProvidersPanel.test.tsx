import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../locales/en.json';
import type { Translations } from '../../../i18n';
import type { ProviderStatus } from '../../../types/integrations';
import type { ExternalToolsStatus } from '../../../types/tools';
import { toolsStatus } from '../../../test/toolsFixtures';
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

  it('switches search suggestions off and remembers it', () => {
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
        onConfigureNavidrome={vi.fn().mockResolvedValue(true)}
        onSignOutProvider={vi.fn().mockResolvedValue(true)}
        onSwitchToGuestMode={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    const toggle = screen.getByRole<HTMLInputElement>('switch', { name: loc.searchView.suggestionsTitle });
    expect(toggle.checked).toBe(true);

    fireEvent.click(toggle);

    expect(toggle.checked).toBe(false);
    expect(localStorage.getItem('auralune_search_suggestions')).toBe('false');
    localStorage.clear();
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
    // `act` also runs the effect that starts listening for the focus; the text can appear before it.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign in in browser' }));
    });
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

  const renderYouTube = (status: ExternalToolsStatus, provider: ProviderStatus, onManageTools = vi.fn()) => {
    render(
      <ProvidersPanel
        loc={loc}
        providers={[provider]}
        activeProvider={provider}
        toolsStatus={status}
        isSubmitting={false}
        authError={null}
        onClearError={vi.fn()}
        onToggleProviderEnabled={vi.fn().mockResolvedValue([])}
        onSignInYouTube={vi.fn().mockResolvedValue(true)}
        onImportYouTubeBrowserCookies={vi.fn().mockResolvedValue(false)}
        onConfigureNavidrome={vi.fn().mockResolvedValue(true)}
        onSignOutProvider={vi.fn().mockResolvedValue(true)}
        onSwitchToGuestMode={vi.fn().mockResolvedValue(undefined)}
        onManageTools={onManageTools}
      />,
    );
    return onManageTools;
  };

  it('shows the yt-dlp in use and links to External tools', () => {
    const onManageTools = renderYouTube(toolsStatus('managed', 'managed'), YT_GUEST);

    expect(screen.getByText(`${loc.tools.sourceManaged} · 2026.12.06`)).toBeTruthy();
    expect(screen.getByText('JS runtime: deno')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: loc.tools.manage }));
    expect(onManageTools).toHaveBeenCalledTimes(1);
  });

  it('offers Set up on the YouTube limitation when yt-dlp is missing', () => {
    const limited: ProviderStatus = {
      ...YT_GUEST,
      limitation: { severity: 'blocked', summary: 'yt-dlp is not installed.' },
    };
    const onManageTools = renderYouTube(toolsStatus('missing', 'managed'), limited);

    fireEvent.click(screen.getByRole('button', { name: loc.tools.setUp }));
    expect(onManageTools).toHaveBeenCalledTimes(1);
  });

  it('explains in the sign-in form that browser sign-in needs yt-dlp', () => {
    renderYouTube(toolsStatus('missing', 'managed'), YT_GUEST);

    fireEvent.click(screen.getByRole('button', { name: loc.searchView.signInBtn }));
    expect(screen.getByText(loc.tools.cookieImportNeedsYtdlp)).toBeTruthy();
  });

  it('shows the YouTube stream quality and saves a new choice', () => {
    const onChangeYouTubeQuality = vi.fn().mockResolvedValue(true);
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
        onImportYouTubeBrowserCookies={vi.fn().mockResolvedValue(false)}
        onConfigureNavidrome={vi.fn().mockResolvedValue(true)}
        onSignOutProvider={vi.fn().mockResolvedValue(true)}
        onSwitchToGuestMode={vi.fn().mockResolvedValue(undefined)}
        youtubeQuality="balanced"
        onChangeYouTubeQuality={onChangeYouTubeQuality}
      />,
    );

    const trigger = screen.getByRole('combobox', { name: loc.searchView.youtubeQualityLabel });
    expect(trigger.textContent).toContain(loc.searchView.youtubeQualityBalanced);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: loc.searchView.youtubeQualityDataSaver }));
    expect(onChangeYouTubeQuality).toHaveBeenCalledWith('data_saver');
  });
});
