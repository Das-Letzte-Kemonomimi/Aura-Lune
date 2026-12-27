import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, renderHook, act, waitFor } from '@testing-library/react';
import { invokeMock } from '../test/ipcMock';
import { PROVIDERS_CHANGED_EVENT } from './useProvidersConfig';
import { useSearchCategories } from './useSearchCategories';
import { useSearchIntegrations } from './useSearchIntegrations';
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

const NAVIDROME_OUT: ProviderStatus = {
  id: 'navidrome',
  display_name: 'Navidrome',
  description: 'Self-hosted',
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
};

// Mounted hooks share the provider store, so each test unmounts its own.
afterEach(cleanup);

describe('useSearchIntegrations', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('remembers what was searched for, but not a filter chip or a search it could not send', async () => {
    localStorage.clear();
    let active = YT_GUEST;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [active, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_query') return { provider_id: 'youtube', query: 'ado', items: [] };
      return null;
    });
    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));
    const recents = () => JSON.parse(localStorage.getItem('auralune_recent_searches') ?? '[]') as string[];

    await act(() => result.current.runSearch('  ado '));
    await act(() => result.current.runSearch('kira'));
    expect(recents()).toEqual(['kira', 'ado']);

    // A chip asks the search on screen again; its place among the recent ones stays.
    await act(() => result.current.runSearch('ado', 'track'));
    expect(recents()).toEqual(['kira', 'ado']);

    active = { ...YT_GUEST, auth_status: { kind: 'signed_out' } };
    await act(() => result.current.refreshProviders());
    await act(() => result.current.runSearch('zutomayo'));
    expect(recents()).toEqual(['kira', 'ado']);
    localStorage.clear();
  });

  it('loads providers with YouTube guest active and fetches browse categories', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') {
        return [{ id: 'jpop', provider_id: 'youtube', title: 'J-Pop', params: 'p1', cover_url: null, section: 'Genres', accent_color: null }];
      }
      if (cmd === 'search_fetch_category_covers') {
        return { jpop: 'https://img.example/jpop-pl.jpg' };
      }
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));
    await waitFor(() => expect(result.current.categories).toHaveLength(1));
    await waitFor(() => expect(result.current.categories[0].cover_url).toBe('https://img.example/jpop-pl.jpg'));
    expect(result.current.activeProvider?.id).toBe('youtube');
    expect(result.current.categories[0].title).toBe('J-Pop');
  });

  it('runs search and triggers playback via search_play_items', async () => {
    const refreshQueue = vi.fn().mockResolvedValue(undefined);
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_query') {
        return {
          provider_id: 'youtube',
          query: 'ado',
          items: [
            {
              id: 'vid1',
              provider_id: 'youtube',
              kind: 'track',
              title: 'Odo',
              subtitle: 'Ado',
              album: null,
              duration_ms: 210000,
              cover_url: null,
              explicit: false,
              browse_params: null,
            },
          ],
        };
      }
      if (cmd === 'search_play_items') return null;
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({ refreshQueue }));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));

    await act(async () => {
      await result.current.runSearch('ado');
    });
    expect(result.current.searchResults?.items).toHaveLength(1);

    await act(async () => {
      await result.current.playItems(result.current.searchResults!.items, 0);
    });
    expect(invokeMock).toHaveBeenCalledWith('search_play_items', {
      items: result.current.searchResults!.items,
      startIndex: 0,
      mode: 'replace',
    });
    expect(refreshQueue).toHaveBeenCalled();
  });

  it.each([
    { setting: 'append', kind: 'track', wholeList: false, mode: 'append' },
    { setting: 'single', kind: 'track', wholeList: false, mode: 'single' },
    // Play all, Shuffle and album cards ask for a list, which "single track" cannot give.
    { setting: 'single', kind: 'track', wholeList: true, mode: 'replace' },
    { setting: 'single', kind: 'album', wholeList: false, mode: 'replace' },
    { setting: 'append', kind: 'album', wholeList: false, mode: 'append' },
  ] as const)(
    'plays a $kind (whole list: $wholeList) with the "$setting" queue setting as $mode',
    async ({ setting, kind, wholeList, mode }) => {
      const items = [
        {
          id: 'x1',
          provider_id: 'youtube',
          kind,
          title: 'Odo',
          subtitle: 'Ado',
          album: null,
          duration_ms: 210000,
          cover_url: null,
          explicit: false,
          browse_params: null,
        },
      ];
      const { result } = renderHook(() => useSearchIntegrations({ enabled: false, albumPlaybackMode: setting }));

      await act(async () => {
        await result.current.playItems(items, 0, wholeList);
      });

      expect(invokeMock).toHaveBeenCalledWith('search_play_items', { items, startIndex: 0, mode });
    },
  );

  it('configures Navidrome and activates it', async () => {
    const navSignedIn: ProviderStatus = {
      ...NAVIDROME_OUT,
      is_active: true,
      is_enabled: true,
      auth_status: { kind: 'signed_in', account_label: 'alice @ music.local' },
      limitation: null,
    };

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_configure_navidrome') return navSignedIn;
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));

    let ok = false;
    await act(async () => {
      ok = await result.current.configureNavidrome('http://music.local:4533', 'alice', 'secret');
    });

    expect(ok).toBe(true);
    expect(result.current.activeProvider?.id).toBe('navidrome');
  });

  it('updates provider cache limit and reflects returned stats', async () => {
    const updatedStats = {
      cache_enabled: true,
      max_mb: 1024,
      used_bytes: 512 * 1024 * 1024,
      cached_tracks: 24,
    };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_get_cache_stats') {
        return { cache_enabled: true, max_mb: 2048, used_bytes: 0, cached_tracks: 0 };
      }
      if (cmd === 'search_update_cache_settings') return updatedStats;
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));

    await act(async () => {
      await result.current.updateCacheSettings(true, 1024);
    });

    expect(invokeMock).toHaveBeenCalledWith('search_update_cache_settings', {
      cacheEnabled: true,
      maxCacheMb: 1024,
    });
    expect(result.current.cacheStats).toEqual(updatedStats);
  });

  it('streams category covers progressively in batches of 6', async () => {
    const manyCategories = Array.from({ length: 8 }, (_, idx) => ({
      id: `cat-${idx}`,
      provider_id: 'youtube',
      title: `Category ${idx}`,
      params: `p-${idx}`,
      cover_url: null,
      section: 'Genres',
      accent_color: null,
    }));
    const batchCalls: string[][] = [];

    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return manyCategories;
      if (cmd === 'search_fetch_category_covers') {
        const cats = (args?.categories as Array<{ id: string }>) ?? [];
        batchCalls.push(cats.map((c) => c.id));
        return Object.fromEntries(cats.map((c) => [c.id, `https://img.example/${c.id}.jpg`]));
      }
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.categories).toHaveLength(8));
    await waitFor(() => expect(result.current.isLoadingCategoryCovers).toBe(false));
    await waitFor(() =>
      expect(result.current.categories.every((c) => Boolean(c.cover_url))).toBe(true),
    );
    expect(batchCalls).toHaveLength(2);
    expect(batchCalls[0]).toHaveLength(6);
    expect(batchCalls[1]).toHaveLength(2);
  });

  it('opens default browser and imports YouTube browser cookies cleanly', async () => {
    const signedInYt = {
      ...YT_GUEST,
      auth_status: { kind: 'signed_in', account_label: 'Listener@yt' },
    };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_open_youtube_auth_browser') return undefined;
      if (cmd === 'search_import_youtube_browser_cookies') return signedInYt;
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));

    let opened = false;
    await act(async () => {
      opened = await result.current.openYouTubeBrowserAuth();
    });
    expect(opened).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('search_open_youtube_auth_browser');

    let imported = false;
    await act(async () => {
      imported = await result.current.importYouTubeFromBrowser();
    });
    expect(imported).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('search_import_youtube_browser_cookies');
    expect(result.current.activeProvider?.auth_status).toEqual({
      kind: 'signed_in',
      account_label: 'Listener@yt',
    });
  });

  it('filters enabledProviders and toggles provider enabled state cleanly', async () => {
    const navEnabled: ProviderStatus = { ...NAVIDROME_OUT, is_enabled: true, is_active: true };
    const ytDisabled: ProviderStatus = { ...YT_GUEST, is_enabled: false, is_active: false };

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_set_provider_enabled') return [ytDisabled, navEnabled];
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));
    expect(result.current.enabledProviders.map((p) => p.id)).toEqual(['youtube']);

    await act(async () => {
      await result.current.toggleProviderEnabled('youtube', false);
    });
    expect(invokeMock).toHaveBeenCalledWith('search_set_provider_enabled', {
      providerId: 'youtube',
      enabled: false,
    });
    expect(result.current.enabledProviders.map((p) => p.id)).toEqual(['navidrome']);
    expect(result.current.activeProvider?.id).toBe('navidrome');
  });

  it('returns to the browse page when the search is cleared', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_query') {
        return {
          provider_id: 'youtube',
          query: 'ado',
          items: [
            {
              id: 'vid1',
              provider_id: 'youtube',
              kind: 'track',
              title: 'Odo',
              subtitle: 'Ado',
              album: null,
              duration_ms: 210000,
              cover_url: null,
              explicit: false,
              browse_params: null,
            },
          ],
        };
      }
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));

    await act(async () => {
      await result.current.runSearch('ado');
    });
    expect(result.current.searchResults).not.toBeNull();
    await act(async () => {
      result.current.changeFilterKind('track');
    });
    expect(result.current.filterKind).toBe('track');

    act(() => {
      result.current.clearSearch();
    });
    expect(result.current.searchResults).toBeNull();
    // The chips are hidden now, so a kind left on would filter the next search unseen.
    expect(result.current.filterKind).toBe('all');
    expect(result.current.searchQuery).toBe('');
  });

  it('keeps an open album and its results when the field is cleared', async () => {
    const album = {
      id: 'alb1',
      provider_id: 'youtube',
      kind: 'album' as const,
      title: 'Kyougen',
      subtitle: 'Ado',
      album: null,
      duration_ms: null,
      cover_url: null,
      explicit: false,
      browse_params: null,
    };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_query') return { provider_id: 'youtube', query: 'ado', items: [album] };
      if (cmd === 'search_get_collection') {
        return { id: 'alb1', provider_id: 'youtube', kind: 'album', title: 'Kyougen', subtitle: 'Ado', cover_url: null, tracks: [] };
      }
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));
    act(() => result.current.setSearchQuery('ado'));
    await act(async () => {
      await result.current.runSearch();
    });
    await act(async () => {
      await result.current.openCollection(album);
    });

    act(() => result.current.clearSearch());
    expect(result.current.searchQuery).toBe('');
    expect(result.current.selectedCollection?.id).toBe('alb1');
    expect(result.current.searchResults).not.toBeNull();

    // Back shows the results again, so the field says what they are for.
    act(() => result.current.backFromCollection());
    expect(result.current.selectedCollection).toBeNull();
    expect(result.current.searchQuery).toBe('ado');
  });

  /** An answer the test gives when it wants to. */
  function pending<T>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  const ALBUM = {
    id: 'alb1',
    provider_id: 'youtube',
    kind: 'album' as const,
    title: 'Kyougen',
    subtitle: 'Ado',
    album: null,
    duration_ms: null,
    cover_url: null,
    explicit: false,
    browse_params: null,
  };
  const category = (providerId: string, id: string) => ({
    id,
    provider_id: providerId,
    title: id,
    params: null,
    cover_url: 'https://img.example/cover.jpg',
    section: null,
    accent_color: null,
  });

  it('shows the page asked for last when an album is still loading', async () => {
    const collection = pending<unknown>();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_query') return { provider_id: 'youtube', query: 'ado', items: [ALBUM] };
      if (cmd === 'search_get_collection') return collection.promise;
      if (cmd === 'search_browse_category_detail') return { sections: [], is_complete: true };
      return null;
    });
    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));

    act(() => void result.current.openCollection(ALBUM));
    expect(result.current.isLoadingCollection).toBe(true);
    await act(() => result.current.runSearch('ado'));
    expect(result.current.isLoadingCollection).toBe(false);
    expect(result.current.searchResults).not.toBeNull();

    act(() => void result.current.openCollection(ALBUM));
    await act(() => result.current.openCategory(category('youtube', 'rock')));
    expect(result.current.isLoadingCollection).toBe(false);

    // The late album does not open over the page.
    await act(async () => collection.resolve({ ...ALBUM, tracks: [] }));
    expect(result.current.selectedCollection).toBeNull();
  });

  it('ends a search or category page that an opened album overtakes', async () => {
    const never = new Promise(() => {});
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST];
      if (cmd === 'search_browse_categories') return [];
      if (cmd === 'search_query' || cmd === 'search_browse_category_detail') return never;
      if (cmd === 'search_get_collection') return { ...ALBUM, tracks: [] };
      return null;
    });
    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.isLoadingProviders).toBe(false));

    act(() => void result.current.runSearch('ado'));
    expect(result.current.isSearching).toBe(true);
    await act(() => result.current.openCollection(ALBUM));
    expect(result.current.isSearching).toBe(false);

    act(() => void result.current.openCategory(category('youtube', 'rock')));
    expect(result.current.isLoadingCategoryDetail).toBe(true);
    act(() => void result.current.runSearch('ado'));
    expect(result.current.isLoadingCategoryDetail).toBe(false);
    act(() => void result.current.openCategory(category('youtube', 'rock')));
    expect(result.current.isSearching).toBe(false);
    await act(() => result.current.openCollection(ALBUM));
    expect(result.current.isLoadingCategoryDetail).toBe(false);
  });

  it('keeps the browse page of one provider apart from another that answers late', async () => {
    const server: ProviderStatus = {
      ...NAVIDROME_OUT,
      is_enabled: true,
      auth_status: { kind: 'signed_in', account_label: 'Ada' },
    };
    const slow: Record<string, ReturnType<typeof pending<unknown>>> = {
      youtube: pending(),
      navidrome: pending(),
    };
    const asked: string[] = [];
    invokeMock.mockImplementation(async (cmd: string, args?: { providerId: string }) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, server];
      if (cmd === 'search_set_active_provider') {
        return { ...(args?.providerId === 'youtube' ? YT_GUEST : server), is_active: true };
      }
      if (cmd === 'search_browse_categories') {
        asked.push(args!.providerId);
        return slow[args!.providerId].promise;
      }
      if (cmd === 'search_get_user_library') return { sections: [], is_complete: true };
      return null;
    });
    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(asked).toEqual(['youtube']));

    await act(() => result.current.selectProvider('navidrome'));
    expect(asked).toEqual(['youtube', 'navidrome']);
    await act(async () => slow.youtube.resolve([category('youtube', 'late')]));
    expect(result.current.isLoadingCategories).toBe(true);
    expect(result.current.categories).toEqual([]);

    await act(async () => slow.navidrome.resolve([category('navidrome', 'rock')]));
    expect(result.current.isLoadingCategories).toBe(false);
    expect(result.current.categories.map((c) => c.id)).toEqual(['rock']);

    // A switch empties the page at once, not when the next provider answers.
    slow.youtube = pending();
    await act(() => result.current.selectProvider('youtube'));
    expect(result.current.categories).toEqual([]);
    expect(result.current.isLoadingCategories).toBe(true);
  });

  it('stops the loading state when the next browse page needs no request', async () => {
    const slow = pending<unknown>();
    invokeMock.mockImplementation(async (cmd: string, args?: { providerId: string }) => {
      if (cmd !== 'search_browse_categories') return null;
      return args?.providerId === 'youtube' ? [category('youtube', 'rock')] : slow.promise;
    });
    const server: ProviderStatus = { ...NAVIDROME_OUT, auth_status: { kind: 'signed_in', account_label: 'Ada' } };
    const shown = { current: 'youtube' };
    const { result } = renderHook(() => useSearchCategories(shown));
    const load = (provider: ProviderStatus) => {
      shown.current = provider.id;
      return result.current.loadCategoriesFor(provider);
    };
    await act(() => load(YT_GUEST));

    const withoutBrowse = { ...YT_GUEST, capabilities: { ...YT_GUEST.capabilities, supports_browse: false } };
    for (const next of [YT_GUEST, withoutBrowse, { ...YT_GUEST, auth_status: { kind: 'signed_out' as const } }]) {
      act(() => void load(server));
      expect(result.current.isLoadingCategories).toBe(true);
      await act(() => load(next));
      expect(result.current.isLoadingCategories).toBe(false);
    }

    act(() => void load(server));
    act(() => result.current.clearCategories());
    expect(result.current.isLoadingCategories).toBe(false);
    await act(async () => slow.resolve([category('navidrome', 'late')]));
    expect(result.current.categories).toEqual([]);
  });

  it('caches opened category sections and forces reload on retryBrowse', async () => {
    let browseCalls = 0;
    let detailCalls = 0;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') return [YT_GUEST, NAVIDROME_OUT];
      if (cmd === 'search_browse_categories') {
        browseCalls += 1;
        return [
          {
            id: 'jpop',
            provider_id: 'youtube',
            title: 'J-Pop',
            params: 'p1',
            cover_url: 'https://img.example/jpop.jpg',
            section: 'Genres',
            accent_color: null,
          },
        ];
      }
      if (cmd === 'search_browse_category_detail') {
        detailCalls += 1;
        return { sections: [{ id: 'sec-1', title: 'Featured', items: [] }], is_complete: true };
      }
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.categories).toHaveLength(1));
    expect(browseCalls).toBe(1);

    const cat = result.current.categories[0];
    await act(async () => {
      await result.current.openCategory(cat);
    });
    await act(async () => {
      result.current.backFromCategory();
      await result.current.openCategory(cat);
    });
    expect(detailCalls).toBe(1);

    await act(async () => {
      await result.current.retryBrowse();
    });
    expect(browseCalls).toBe(2);
  });

  it('asks again for a page and a library that could only be loaded in part', async () => {
    const answers: Record<string, number> = { search_browse_category_detail: 0, search_get_user_library: 0 };
    const section = (id: string) => ({ id, title: id, items: [] });
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') {
        return [{ ...YT_GUEST, auth_status: { kind: 'signed_in', label: 'Ada' } }];
      }
      if (cmd === 'search_browse_categories') {
        return [{ id: 'rock', provider_id: 'youtube', title: 'Rock', params: null, cover_url: null }];
      }
      if (cmd in answers) {
        answers[cmd] += 1;
        return answers[cmd] === 1
          ? { sections: [section('albums')], is_complete: false }
          : { sections: [section('albums'), section('songs')], is_complete: true };
      }
      return null;
    });

    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.categories).toHaveLength(1));
    const category = result.current.categories[0];
    const open = () => act(() => result.current.openCategory(category));

    await open();
    expect(result.current.categorySections).toHaveLength(1);
    await open();
    expect(result.current.categorySections).toHaveLength(2);
    await open();
    expect(answers.search_browse_category_detail).toBe(2);

    const provider = result.current.providers[0];
    const loader = renderHook(() => useSearchCategories({ current: provider.id }));
    const library = () => loader.result.current.userLibrarySections;
    answers.search_get_user_library = 0;

    await act(() => loader.result.current.loadCategoriesFor(provider));
    await waitFor(() => expect(library()).toHaveLength(1));
    await act(() => loader.result.current.loadCategoriesFor(provider));
    await waitFor(() => expect(library()).toHaveLength(2));
    await act(() => loader.result.current.loadCategoriesFor(provider));
    expect(answers.search_get_user_library).toBe(2);
  });

  it('does not show the pages of another account of the same provider', async () => {
    let account = 'ado @ one.local';
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'search_providers_list') {
        return [{ ...YT_GUEST, auth_status: { kind: 'signed_in', account_label: account } }];
      }
      if (cmd === 'search_browse_categories') {
        return [{ id: 'rock', provider_id: 'youtube', title: account, params: null, cover_url: null }];
      }
      if (cmd === 'search_browse_category_detail' || cmd === 'search_get_user_library') {
        return { sections: [{ id: 's', title: account, items: [] }], is_complete: true };
      }
      return null;
    });
    const { result } = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(result.current.userLibrarySections[0]?.title).toBe('ado @ one.local'));
    await act(() => result.current.openCategory(result.current.categories[0]));

    // Settings has its own copy of the providers and reports a change with an event.
    account = 'ado @ two.local';
    await act(async () => {
      window.dispatchEvent(new CustomEvent(PROVIDERS_CHANGED_EVENT, { detail: 0 }));
    });

    await waitFor(() => expect(result.current.userLibrarySections[0]?.title).toBe('ado @ two.local'));
    expect(result.current.categories[0].title).toBe('ado @ two.local');
    await act(() => result.current.openCategory(result.current.categories[0]));
    expect(result.current.categorySections[0].title).toBe('ado @ two.local');
  });
});
