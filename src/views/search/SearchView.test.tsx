import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';
import { downloadJobsStore } from '../../state/volatileStores';
import { downloadJob } from '../../test/downloadJobs';
import { useSearchIntegrations } from '../../hooks/useSearchIntegrations';
import { SearchView, type SearchViewProps } from './SearchView';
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

const loc = getTranslations('en');

/** The tab with its own search manager, which the app keeps in the library context. */
function SearchTab({
  showMessage = vi.fn(),
  onOpenDownloads = vi.fn(),
  onOpenProvidersSettings = vi.fn(),
  refreshQueue,
}: Partial<Omit<SearchViewProps, 'searchManager'>> & { refreshQueue?: () => Promise<void> }) {
  return (
    <SearchView
      loc={loc}
      playingUris={[]}
      showMessage={showMessage}
      onOpenDownloads={onOpenDownloads}
      onOpenProvidersSettings={onOpenProvidersSettings}
      searchManager={useSearchIntegrations({ refreshQueue, showMessage })}
    />
  );
}

describe('SearchView', () => {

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
        const sections = [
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
        return { sections, is_complete: true };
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
        return { sections: [], is_complete: true };
      }
      if (cmd === 'search_get_collection') {
        return {
          id: 'PL1',
          provider_id: 'youtube',
          kind: 'playlist',
          title: 'JAPANIQUE',
          subtitle: 'Kenshi Yonezu',
          cover_url: null,
          tracks: [],
        };
      }
      return null;
    });
  });

  afterEach(() => {
    cleanup();
    downloadJobsStore.set([]);
  });

  it('renders Browse all categories under section headlines with covers and drills down', async () => {
    const { container } = render(<SearchTab />);

    expect(await screen.findByText('Genres')).toBeTruthy();
    expect(screen.getByText('Moods & moments')).toBeTruthy();
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('https://img.example/jpop-playlist.jpg'));

    fireEvent.click(screen.getByRole('button', { name: 'J-Pop' }));

    expect(await screen.findByText('Featured playlists')).toBeTruthy();
    expect(screen.getByText('JAPANIQUE')).toBeTruthy();
    // Single item carousel with zero overflow must not show redundant scroll arrows.
    expect(screen.queryByRole('button', { name: 'Scroll left' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Scroll right' })).toBeNull();
  });

  it('loads more songs under their chip and offers to try again after a failure', async () => {
    const base = invokeMock.getMockImplementation()!;
    const song = (id: string) => ({ id, provider_id: 'youtube', kind: 'track', title: id });
    let answer!: () => void;
    let failing = true;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd !== 'search_query') return base(cmd, args);
      const { cursor } = args as { cursor: string | null };
      if (!cursor) return { provider_id: 'youtube', query: 'kira', items: [song('First')], next_cursor: 't1' };
      if (failing) {
        failing = false;
        throw new Error('offline');
      }
      await new Promise<void>((done) => {
        answer = done;
      });
      return { provider_id: 'youtube', query: 'kira', items: [song('Second')], next_cursor: null };
    });
    render(<SearchTab />);

    const input = await screen.findByPlaceholderText('What do you want to listen to?');
    fireEvent.change(input, { target: { value: 'kira' } });
    fireEvent.submit(input.closest('form')!);
    await screen.findByRole('button', { name: 'Play: First' });
    fireEvent.click(screen.getByRole('button', { name: loc.searchView.filterSongs }));

    fireEvent.click(await screen.findByRole('button', { name: loc.searchView.loadMoreBtn }));
    expect(await screen.findByText(loc.searchView.loadMoreFailed)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: loc.searchView.retryBtn }));
    expect(await screen.findByRole('button', { name: loc.searchView.loadMoreBtn, busy: true })).toBeTruthy();

    answer();
    expect(await screen.findByRole('button', { name: 'Play: Second' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play: First' })).toBeTruthy();
  });

  it('searches the picked row, not what the field held before it', async () => {
    localStorage.setItem('auralune_recent_searches', JSON.stringify(['kira']));
    render(<SearchTab />);
    expect(await screen.findByText('J-Pop')).toBeTruthy();

    const input = screen.getByRole<HTMLInputElement>('combobox', { name: loc.searchView.searchPlaceholder });
    fireEvent.change(input, { target: { value: 'ki' } });
    fireEvent.click(await screen.findByRole('option', { name: /kira/ }));

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('search_query', expect.objectContaining({ query: 'kira' })),
    );
    expect(invokeMock).not.toHaveBeenCalledWith('search_query', expect.objectContaining({ query: 'ki' }));
    expect(input.value).toBe('kira');
    localStorage.clear();
  });

  it('searches and plays a track', async () => {
    const refreshQueue = vi.fn().mockResolvedValue(undefined);
    render(<SearchTab refreshQueue={refreshQueue} />);

    const input = await screen.findByPlaceholderText('What do you want to listen to?');
    fireEvent.change(input, { target: { value: 'kira' } });
    fireEvent.submit(input.closest('form')!);

    fireEvent.click(await screen.findByRole('button', { name: 'Play: KIRA' }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('search_play_items', {
        items: expect.arrayContaining([expect.objectContaining({ id: 'vid-kira' })]),
        startIndex: 0,
        mode: 'replace',
      });
    });
  });

  it('queues a download from a result, says so and shows it on the row', async () => {
    const showMessage = vi.fn();
    const onOpenDownloads = vi.fn();
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) =>
      cmd === 'ytdlp_enqueue_provider_items' ? downloadJob({ url: 'https://music.youtube.com/watch?v=vid-kira' }) : base(cmd, args),
    );
    render(<SearchTab showMessage={showMessage} onOpenDownloads={onOpenDownloads} />);

    const input = await screen.findByPlaceholderText('What do you want to listen to?');
    fireEvent.change(input, { target: { value: 'kira' } });
    fireEvent.submit(input.closest('form')!);
    fireEvent.click(await screen.findByRole('button', { name: loc.downloads.downloadTrack }));

    expect(await screen.findByRole('status', { name: `${loc.downloads.statePending}: KIRA` })).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith('ytdlp_enqueue_provider_items', {
      request: { provider_id: 'youtube', kind: 'track', external_id: 'vid-kira', title: 'KIRA' },
    });
    expect(showMessage).toHaveBeenCalledWith(
      loc.downloads.addedToDownloads,
      false,
      expect.objectContaining({ label: loc.downloads.showDownloads }),
    );
    expect(screen.getByRole('button', { name: 'Downloads: 1 in progress' })).toBeTruthy();

    showMessage.mock.calls[0][2].onClick();
    expect(onOpenDownloads).toHaveBeenCalledTimes(1);
  });

  it('returns to browsing when the search is cleared and switches source from the tabs', async () => {
    render(<SearchTab />);
    expect(await screen.findByText('J-Pop')).toBeTruthy();

    const input = screen.getByPlaceholderText('What do you want to listen to?');
    fireEvent.change(input, { target: { value: 'kira' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('KIRA')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(await screen.findByText('J-Pop')).toBeTruthy();

    // Only the sources that are switched on get a tab.
    const sources = screen.getByRole('tablist', { name: 'Switch streaming provider' });
    expect(within(sources).getByRole('tab', { name: 'YouTube Music' }).getAttribute('aria-selected')).toBe('true');
    expect(within(sources).queryByRole('tab', { name: /Navidrome/ })).toBeNull();

    fireEvent.click(within(sources).getByRole('tab', { name: /Jellyfin/ }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('search_set_active_provider', {
        providerId: 'jellyfin',
      }),
    );
  });

  it('returns to the same place in a category after a playlist is closed', async () => {
    render(
      <main>
        <SearchTab />
      </main>,
    );
    const page = screen.getByRole('main');

    fireEvent.click(await screen.findByRole('button', { name: 'J-Pop' }));
    await screen.findByText('Featured playlists');
    page.scrollTop = 420;
    fireEvent.scroll(page);

    fireEvent.click(screen.getByRole('button', { name: 'JAPANIQUE' }));
    await waitFor(() => expect(screen.queryByText('Featured playlists')).toBeNull());
    expect(page.scrollTop).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Featured playlists')).toBeTruthy();
    expect(page.scrollTop).toBe(420);
  });

  it('opens the provider settings', async () => {
    const onOpenProvidersSettings = vi.fn();
    render(<SearchTab onOpenProvidersSettings={onOpenProvidersSettings} />);
    await screen.findByText('J-Pop');

    fireEvent.click(screen.getByRole('button', { name: 'Providers' }));
    expect(onOpenProvidersSettings).toHaveBeenCalled();
  });
});
