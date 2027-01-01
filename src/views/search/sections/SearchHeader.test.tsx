import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import type { ProviderStatus } from '../../../types/integrations';
import { SearchHeader } from './SearchHeader';

const loc = getTranslations('en');
const copy = loc.searchView;

function provider(id: string, name: string, auth: ProviderStatus['auth_status']): ProviderStatus {
  return {
    id,
    display_name: name,
    description: '',
    is_default: id === 'youtube',
    is_active: id === 'youtube',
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
    auth_status: auth,
    limitation: null,
  };
}

const YOUTUBE = provider('youtube', 'YouTube Music', { kind: 'guest', label: 'guest' });
const JELLYFIN = provider('jellyfin', 'Jellyfin', { kind: 'signed_in', account_label: 'demo' });

function renderHeader(props: Partial<React.ComponentProps<typeof SearchHeader>> = {}) {
  const handlers = {
    onSearchQueryChange: vi.fn(),
    onFilterChange: vi.fn(),
    onSubmitSearch: vi.fn(),
    onClearSearch: vi.fn(),
    onSelectProvider: vi.fn(),
    onOpenProviders: vi.fn(),
    onOpenDownloads: vi.fn(),
  };
  render(
    <SearchHeader
      loc={loc}
      enabledProviders={[YOUTUBE, JELLYFIN]}
      activeProvider={YOUTUBE}
      noProviders={false}
      searchQuery=""
      filterKind="all"
      isSearching={false}
      hasResults={false}
      activeDownloads={0}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

describe('SearchHeader', () => {
  afterEach(cleanup);

  it('searches when the field is submitted', () => {
    const { onSubmitSearch } = renderHeader({ searchQuery: 'ado' });

    fireEvent.submit(screen.getByRole('search'));

    expect(onSubmitSearch).toHaveBeenCalledTimes(1);
  });

  it('clears the search with Escape, and leaves an empty field alone', () => {
    const { onClearSearch } = renderHeader({ searchQuery: 'ado' });
    fireEvent.keyDown(screen.getByRole('combobox', { name: copy.searchPlaceholder }), { key: 'Escape' });
    expect(onClearSearch).toHaveBeenCalledTimes(1);

    cleanup();
    const empty = renderHeader();
    fireEvent.keyDown(screen.getByRole('combobox', { name: copy.searchPlaceholder }), { key: 'Escape' });
    expect(empty.onClearSearch).not.toHaveBeenCalled();
  });

  it('offers the filters only once there is something to filter', () => {
    renderHeader();
    expect(screen.queryByRole('button', { name: copy.filterAlbums })).toBeNull();

    cleanup();
    const { onFilterChange } = renderHeader({ hasResults: true });
    fireEvent.click(screen.getByRole('button', { name: copy.filterAlbums }));
    expect(onFilterChange).toHaveBeenCalledWith('album');
  });

  it('shows a spinner in place of the clear button while searching', () => {
    renderHeader({ searchQuery: 'ado', isSearching: true });

    expect(screen.getByRole('status', { name: copy.searching })).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.clearSearch })).toBeNull();
  });

  it('switches to another source from its tab and says whether it is signed in', () => {
    const { onSelectProvider } = renderHeader();

    const jellyfin = screen.getByRole('tab', { name: /Jellyfin/ });
    expect(within(jellyfin).getByRole('img', { name: copy.signedInBadge })).toBeTruthy();
    fireEvent.click(jellyfin);
    expect(onSelectProvider).toHaveBeenCalledWith('jellyfin');

    // The source already in use is not selected again.
    fireEvent.click(screen.getByRole('tab', { name: 'YouTube Music' }));
    expect(onSelectProvider).toHaveBeenCalledTimes(1);
  });

  it('names a single source without offering a switch', () => {
    renderHeader({ enabledProviders: [YOUTUBE] });

    expect(screen.getByText('YouTube Music')).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('opens Downloads and says how many are in progress', () => {
    const onOpenDownloads = vi.fn();
    renderHeader({ onOpenDownloads, activeDownloads: 2 });

    fireEvent.click(screen.getByRole('button', { name: 'Downloads: 2 in progress' }));

    expect(onOpenDownloads).toHaveBeenCalledTimes(1);
  });

  it('opens the provider settings', () => {
    const { onOpenProviders } = renderHeader();

    fireEvent.click(screen.getByRole('button', { name: copy.providersTitle }));

    expect(onOpenProviders).toHaveBeenCalledTimes(1);
  });
});
