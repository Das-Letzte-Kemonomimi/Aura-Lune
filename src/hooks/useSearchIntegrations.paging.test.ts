import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import type { CatalogItem, CatalogItemKind, ProviderStatus, SearchResults } from '../types/integrations';
import { PROVIDERS_CHANGED_EVENT } from './useProvidersConfig';
import { useSearchIntegrations } from './useSearchIntegrations';

const YOUTUBE: ProviderStatus = {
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
    auth_kinds: ['guest'],
  },
  auth_status: { kind: 'guest', label: 'youtube-guest' },
  limitation: null,
};

function item(id: string, kind: CatalogItemKind = 'track'): CatalogItem {
  return {
    id,
    provider_id: 'youtube',
    kind,
    title: id,
    subtitle: null,
    album: null,
    duration_ms: null,
    cover_url: null,
    explicit: false,
    browse_params: null,
  };
}

function page(ids: string[], nextCursor: string | null, query = 'ado'): SearchResults {
  return { provider_id: 'youtube', query, items: ids.map((id) => item(id)), next_cursor: nextCursor };
}

interface SearchArgs {
  query: string;
  kind: CatalogItemKind | null;
  cursor: string | null;
}

/** Answers `search_query` with `answer`; a rejected promise is a failed command. */
function mockSearch(answer: (args: SearchArgs) => unknown, provider: () => ProviderStatus = () => YOUTUBE) {
  invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === 'search_providers_list') return [provider()];
    if (cmd === 'search_browse_categories') return [];
    if (cmd === 'search_query') return answer(args as SearchArgs);
    if (cmd === 'search_get_collection') {
      return { id: 'alb1', provider_id: 'youtube', kind: 'album', title: 'Kyougen', subtitle: null, cover_url: null, tracks: [] };
    }
    return null;
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const searchCalls = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'search_query').map(([, args]) => args as SearchArgs);

const cursorsAsked = () => searchCalls().map((args) => args.cursor);

/** The hook with results for "ado" under Songs on screen. */
async function searched(showMessage = vi.fn()) {
  const hook = renderHook(() => useSearchIntegrations({ showMessage }));
  await waitFor(() => expect(hook.result.current.isLoadingProviders).toBe(false));
  act(() => hook.result.current.setSearchQuery('ado'));
  await act(async () => {
    await hook.result.current.runSearch('ado', 'track');
  });
  return hook;
}

type Hook = Awaited<ReturnType<typeof searched>>;

const shownIds = ({ result }: Hook) => result.current.searchResults?.items.map((i) => i.id);

async function loadMore({ result }: Hook) {
  await act(async () => {
    await result.current.loadMoreResults();
  });
}

afterEach(cleanup);

describe('useSearchIntegrations: more results', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('adds the next page of the results on screen, whatever the field and chips say', async () => {
    mockSearch(({ cursor, kind }) => {
      if (kind === 'album') throw new Error('offline');
      return cursor ? page(['b', 'c'], 't2') : page(['a', 'b'], 't1');
    });
    const hook = await searched();
    // Typed but not submitted, and a filter whose search failed: the results stay as they were.
    act(() => hook.result.current.setSearchQuery('something else'));
    await act(async () => hook.result.current.changeFilterKind('album'));
    invokeMock.mockClear();

    await loadMore(hook);

    expect(shownIds(hook)).toEqual(['a', 'b', 'c']);
    expect(hook.result.current.searchResults?.next_cursor).toBe('t2');
    expect(invokeMock).toHaveBeenCalledWith('search_query', {
      providerId: 'youtube',
      query: 'ado',
      kind: 'track',
      limit: 50,
      cursor: 't1',
    });
  });

  it('asks for nothing when no page follows', async () => {
    mockSearch(() => page(['a'], null));
    const hook = await searched();

    await loadMore(hook);

    expect(cursorsAsked()).toEqual([null]);
  });

  it('follows the cursor past empty pages and repeats until something new arrives', async () => {
    mockSearch(({ cursor }) => {
      if (cursor === null) return page(['a'], 't1');
      if (cursor === 't1') return page([], 't2');
      if (cursor === 't2') return page(['b'], 't3');
      return page(['c'], null);
    });
    const hook = await searched();

    await loadMore(hook);

    expect(shownIds(hook)).toEqual(['a', 'b']);
    expect(cursorsAsked()).toEqual([null, 't1', 't2']);
    expect(hook.result.current.searchResults?.next_cursor).toBe('t3');
  });

  it('ends the list after three pages with nothing new', async () => {
    let next = 0;
    mockSearch(() => page(['a'], `t${++next}`));
    const hook = await searched();

    await loadMore(hook);

    expect(cursorsAsked()).toEqual([null, 't1', 't2', 't3']);
    expect(hook.result.current.searchResults?.next_cursor).toBeNull();
    expect(hook.result.current.isLoadingMore).toBe(false);
  });

  it('keeps the list after a failure and tries the same page again', async () => {
    let failing = true;
    mockSearch(({ cursor }) => {
      if (cursor === null) return page(['a'], 't1');
      if (cursor === 't1') return page(['a'], 't2');
      if (failing) throw new Error('HTTP 400');
      return page(['b'], null);
    });
    const showMessage = vi.fn();
    const hook = await searched(showMessage);

    await loadMore(hook);

    expect(hook.result.current.loadMoreFailed).toBe(true);
    expect(hook.result.current.isLoadingMore).toBe(false);
    expect(shownIds(hook)).toEqual(['a']);
    // Loading was not the listener's action, so the list says it instead of a message.
    expect(showMessage).not.toHaveBeenCalled();

    failing = false;
    await loadMore(hook);

    expect(hook.result.current.loadMoreFailed).toBe(false);
    expect(shownIds(hook)).toEqual(['a', 'b']);
    expect(cursorsAsked()).toEqual([null, 't1', 't2', 't2']);
  });

  it('loads one page at a time, without the loading state of a new search', async () => {
    const answer = deferred<SearchResults>();
    mockSearch(({ cursor }) => (cursor ? answer.promise : page(['a'], 't1')));
    const hook = await searched();

    act(() => void hook.result.current.loadMoreResults());
    act(() => void hook.result.current.loadMoreResults());

    expect(hook.result.current.isLoadingMore).toBe(true);
    // A search's loading state would swap the list for a skeleton and lose the scroll position.
    expect(hook.result.current.isSearching).toBe(false);
    expect(cursorsAsked()).toEqual([null, 't1']);
    await act(async () => answer.resolve(page(['b'], null)));
    expect(hook.result.current.isLoadingMore).toBe(false);
  });

  it('drops a page that arrives after a new search', async () => {
    const answer = deferred<SearchResults>();
    mockSearch(({ cursor, query }) => (cursor ? answer.promise : page([query], 't1', query)));
    const hook = await searched();

    act(() => void hook.result.current.loadMoreResults());
    await act(async () => {
      await hook.result.current.runSearch('yoasobi', 'track');
    });
    await act(async () => answer.resolve(page(['late'], 't9')));

    expect(shownIds(hook)).toEqual(['yoasobi']);
    expect(hook.result.current.searchResults?.next_cursor).toBe('t1');
    expect(hook.result.current.isLoadingMore).toBe(false);
  });

  it('drops a page that arrives after the search was cleared', async () => {
    const answer = deferred<SearchResults>();
    mockSearch(({ cursor }) => (cursor ? answer.promise : page(['a'], 't1')));
    const hook = await searched();

    act(() => void hook.result.current.loadMoreResults());
    act(() => hook.result.current.clearSearch());
    await act(async () => answer.resolve(page(['late'], null)));

    expect(hook.result.current.searchResults).toBeNull();
    expect(hook.result.current.isLoadingMore).toBe(false);
  });

  it('keeps a page that arrives while an album is open', async () => {
    const answer = deferred<SearchResults>();
    mockSearch(({ cursor }) => (cursor ? answer.promise : page(['a'], 't1')));
    const hook = await searched();

    act(() => void hook.result.current.loadMoreResults());
    await act(async () => {
      await hook.result.current.openCollection(item('alb1', 'album'));
    });
    await act(async () => answer.resolve(page(['b'], null)));
    act(() => hook.result.current.backFromCollection());

    expect(shownIds(hook)).toEqual(['a', 'b']);
    expect(hook.result.current.isLoadingMore).toBe(false);
  });

  it('drops the list and a page on its way when the provider signs in to another account', async () => {
    const answer = deferred<SearchResults>();
    let account = 'ado @ one.local';
    mockSearch(
      ({ cursor }) => (cursor ? answer.promise : page(['a'], '50')),
      () => ({ ...YOUTUBE, auth_status: { kind: 'signed_in', account_label: account } }),
    );
    const hook = await searched();
    act(() => void hook.result.current.loadMoreResults());

    // Settings reports a change with an event: the provider keeps its id.
    account = 'ado @ two.local';
    await act(async () => {
      window.dispatchEvent(new CustomEvent(PROVIDERS_CHANGED_EVENT, { detail: 0 }));
    });
    await act(async () => answer.resolve(page(['late'], null)));

    expect(hook.result.current.searchResults).toBeNull();
    expect(hook.result.current.isLoadingMore).toBe(false);
  });

  it('is not held up by the failed or unanswered page of an earlier search', async () => {
    const old = deferred<SearchResults>();
    mockSearch(({ cursor, query }) => {
      if (cursor === 't-ado') return old.promise;
      return cursor ? page(['next'], null, query) : page([query], `t-${query}`, query);
    });
    const hook = await searched();

    act(() => void hook.result.current.loadMoreResults());
    await act(async () => {
      await hook.result.current.runSearch('yoasobi', 'track');
    });
    await act(async () => old.reject(new Error('HTTP 400')));

    expect(hook.result.current.loadMoreFailed).toBe(false);
    await loadMore(hook);
    expect(shownIds(hook)).toEqual(['yoasobi', 'next']);
  });
});

describe('useSearchIntegrations: a filter chip before its list is there', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('asks the running search again under the chosen kind', async () => {
    const overview = deferred<SearchResults>();
    mockSearch(({ kind }) => (kind ? page(['song'], 't1') : overview.promise));
    const hook = renderHook(() => useSearchIntegrations({}));
    await waitFor(() => expect(hook.result.current.isLoadingProviders).toBe(false));

    act(() => hook.result.current.setSearchQuery('ado'));
    act(() => void hook.result.current.runSearch());
    // Erased by hand while the search runs: the chip still means that search.
    act(() => hook.result.current.setSearchQuery(''));
    await act(async () => hook.result.current.changeFilterKind('track'));
    await act(async () => overview.resolve(page(['preview'], null)));

    expect(searchCalls().map((args) => [args.query, args.kind])).toEqual([['ado', null], ['ado', 'track']]);
    expect(shownIds(hook)).toEqual(['song']);
    expect(hook.result.current.searchResults?.next_cursor).toBe('t1');
  });

  it('asks the shown search again after the field was erased', async () => {
    mockSearch(({ kind }) => page([kind ?? 'preview'], null));
    const hook = await searched();

    act(() => hook.result.current.setSearchQuery(''));
    await act(async () => hook.result.current.changeFilterKind('album'));

    expect(shownIds(hook)).toEqual(['album']);
  });
});
