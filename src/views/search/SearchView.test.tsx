import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';
import { SearchView } from './SearchView';
import type { ProviderStatus } from '../../types/integrations';

const PROVIDERS: ProviderStatus[] = [
  {
    id: 'youtube',
    display_name: 'YouTube Music',
    description: 'Free streaming with Guest mode by default',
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
  },
  {
    id: 'navidrome',
    display_name: 'Navidrome',
    description: 'Self-hosted Subsonic / OpenSubsonic server',
    is_default: false,
    is_active: false,
    is_enabled: false,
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
    limitation: { severity: 'info', summary: 'Connect your server' },
  },
  {
    id: 'jellyfin',
    display_name: 'Jellyfin',
    description: 'Self-hosted media server',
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
    auth_status: { kind: 'signed_in', account_label: 'demo @ jellyfin.local' },
    limitation: null,
  },
];

describe('SearchView', () => {
  const loc = getTranslations('en');

  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return PROVIDERS;
      if (cmd === 'search_browse_categories') {
        return [
          {
            id: 'jpop',
            provider_id: 'youtube',
            title: 'J-Pop',
            params: 'p-jpop',
            cover_url: null,
            section: 'Genres',
            accent_color: '#483bff',
          },
          {
            id: 'chill',
            provider_id: 'youtube',
            title: 'Chill',
            params: 'p-chill',
            cover_url: null,
            section: 'Moods & moments',
            accent_color: '#ff554c',
          },
        ];
      }
      if (cmd === 'search_fetch_category_covers') {
        return {
          jpop: 'https://img.example/jpop-playlist.jpg',
          chill: 'https://img.example/chill-playlist.jpg',
        };
      }
      if (cmd === 'search_browse_category_detail') {
        return [
          {
            id: 'sec-1',
            title: 'Featured playlists',
            items: [
              {
                id: 'PL1',
                provider_id: 'youtube',
                kind: 'playlist',
                title: 'JAPANIQUE',
                subtitle: 'Kenshi Yonezu',
                album: null,
                duration_ms: null,
                cover_url: null,
                explicit: false,
                browse_params: null,
              },
            ],
          },
        ];
      }
      if (cmd === 'search_query') {
        return {
          provider_id: 'youtube',
          query: 'kira',
          items: [
            {
              id: 'vid-kira',
              provider_id: 'youtube',
              kind: 'track',
              title: 'KIRA',
              subtitle: 'Ado',
              album: 'Single',
              duration_ms: 195000,
              cover_url: null,
              explicit: false,
              browse_params: null,
            },
          ],
        };
      }
      if (cmd === 'search_set_active_provider') {
        return { ...PROVIDERS[2], is_active: true };
      }
      if (cmd === 'search_get_user_library') {
        return [];
      }
      return null;
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders Browse all categories under section headlines with covers and drills down', async () => {
    render(<SearchView loc={loc} />);

    expect(await screen.findByText('Genres')).toBeTruthy();
    expect(screen.getByText('Moods & moments')).toBeTruthy();
    const jpopImg = await screen.findByAltText('J-Pop');
    expect(jpopImg.getAttribute('src')).toBe('https://img.example/jpop-playlist.jpg');
    expect(jpopImg.closest('button')?.className).toContain('border-t-4');

    fireEvent.click(screen.getByText('J-Pop'));

    expect(await screen.findByText('Featured playlists')).toBeTruthy();
    expect(screen.getByText('JAPANIQUE')).toBeTruthy();
    // Single item carousel with zero overflow must not show redundant scroll arrows.
    expect(screen.queryByRole('button', { name: 'Scroll left' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Scroll right' })).toBeNull();
  });

  it('searches and plays a track', async () => {
    const refreshQueue = vi.fn().mockResolvedValue(undefined);
    render(<SearchView loc={loc} refreshQueue={refreshQueue} />);

    const input = await screen.findByPlaceholderText('What do you want to listen to?');
    fireEvent.change(input, { target: { value: 'kira' } });
    fireEvent.submit(input.closest('form')!);

    expect(await screen.findByText('KIRA')).toBeTruthy();
    fireEvent.click(screen.getByText('KIRA'));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('search_play_items', {
        items: expect.arrayContaining([expect.objectContaining({ id: 'vid-kira' })]),
        startIndex: 0,
        mode: 'replace',
      });
    });
  });

  it('shows enabled providers in the search dropdown and navigates Home after searching', async () => {
    render(<SearchView loc={loc} />);
    expect(await screen.findByText('J-Pop')).toBeTruthy();

    const homeBtn = screen.getByRole('button', { name: 'Home' });
    expect((homeBtn as HTMLButtonElement).disabled).toBe(true);

    const input = screen.getByPlaceholderText('What do you want to listen to?');
    fireEvent.change(input, { target: { value: 'kira' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('KIRA')).toBeTruthy();
    expect((homeBtn as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(homeBtn);
    expect(await screen.findByText('J-Pop')).toBeTruthy();

    const selector = screen.getByRole('combobox', { name: 'Switch streaming provider' });
    fireEvent.click(selector);
    expect(await screen.findByRole('option', { name: 'Jellyfin' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Navidrome' })).toBeNull();

    fireEvent.click(screen.getByRole('option', { name: 'Jellyfin' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('search_set_active_provider', {
        providerId: 'jellyfin',
      }),
    );
  });

  it('opens ProvidersModal with Guest mode active', async () => {
    render(<SearchView loc={loc} />);
    await screen.findByText('J-Pop');

    fireEvent.click(screen.getByRole('button', { name: 'Providers' }));
    expect(await screen.findByText('Streaming services')).toBeTruthy();
    expect(screen.getByText('Guest mode')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Enable YouTube Music' })).toBeTruthy();
  });
});
