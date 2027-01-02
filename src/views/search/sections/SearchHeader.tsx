import React from 'react';
import { Download, Globe, HardDrive, Search, Settings } from '../../../components/ui/icons';
import {
  Card,
  Chip,
  IconButton,
  PageHeader,
  SegmentedControl,
  StatusDot,
  type SegmentedItem,
} from '../../../components/ui';
import type { SearchFilterKind } from '../../../hooks/useSearchIntegrations';
import type { ProviderStatus } from '../../../types/integrations';
import { resolveSearchCopy, type SearchCopy } from '../searchCopy';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { SearchField } from './SearchField';

interface SearchHeaderProps {
  loc: Translations;
  enabledProviders: ProviderStatus[];
  activeProvider: ProviderStatus | null;
  /** No source is switched on, so there is nothing to search. */
  noProviders: boolean;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  filterKind: SearchFilterKind;
  onFilterChange: (kind: SearchFilterKind) => void;
  isSearching: boolean;
  hasResults: boolean;
  /** Searches what the field holds, or `query`: a row picked from its list. */
  onSubmitSearch: (query?: string) => void;
  onClearSearch: () => void;
  onSelectProvider: (providerId: string) => void;
  onOpenProviders: () => void;
  /** Downloads waiting or running, shown on the Downloads button. */
  activeDownloads: number;
  onOpenDownloads: () => void;
}

function providerIcon(providerId: string) {
  return providerId === 'navidrome' || providerId === 'jellyfin' ? <HardDrive size={16} /> : <Globe size={16} />;
}

/** Sign-in state of a source in words. */
function authText(provider: ProviderStatus, copy: SearchCopy): string {
  if (provider.auth_status.kind === 'guest') return copy.guestBadge;
  return provider.auth_status.kind === 'signed_in' ? copy.signedInBadge : copy.setupNeededBadge;
}

/** Top of the Search tab: its heading, the search field, the sources to search in and the result filters. */
export const SearchHeader: React.FC<SearchHeaderProps> = ({
  loc,
  enabledProviders,
  activeProvider,
  noProviders,
  searchQuery,
  onSearchQueryChange,
  filterKind,
  onFilterChange,
  isSearching,
  hasResults,
  onSubmitSearch,
  onClearSearch,
  onSelectProvider,
  onOpenProviders,
  activeDownloads,
  onOpenDownloads,
}) => {
  const copy = resolveSearchCopy(loc);
  const canClear = Boolean(searchQuery) || hasResults;

  const filterChips: ReadonlyArray<{ id: SearchFilterKind; label: string }> = [
    { id: 'all', label: copy.filterAll },
    { id: 'track', label: copy.filterSongs },
    { id: 'album', label: copy.filterAlbums },
    { id: 'artist', label: copy.filterArtists },
    { id: 'playlist', label: copy.filterPlaylists },
  ];

  const sourceTabs: SegmentedItem<string>[] = enabledProviders.map((provider) => ({
    value: provider.id,
    icon: providerIcon(provider.id),
    title: `${provider.display_name} · ${authText(provider, copy)}`,
    label: (
      <>
        {provider.display_name}
        {provider.auth_status.kind === 'signed_out' && (
          <StatusDot tone="amber" label={copy.setupNeededBadge} className="size-1.5" />
        )}
      </>
    ),
  }));
  const onlySource = enabledProviders.length === 1 ? enabledProviders[0] : null;

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-3">
      <PageHeader
        icon={<Search />}
        title={loc.nav.search}
        actions={
          <>
            <span className="relative flex">
              <IconButton
                variant="secondary"
                label={activeDownloads > 0 ? fmt(loc.downloads.activeCount, activeDownloads) : loc.downloads.title}
                onClick={onOpenDownloads}
              >
                <Download />
              </IconButton>
              {activeDownloads > 0 && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-pink px-1 text-2xs font-semibold text-on-accent tabular-nums"
                >
                  {activeDownloads}
                </span>
              )}
            </span>
            <IconButton variant="secondary" label={copy.providersTitle} onClick={onOpenProviders}>
              <Settings />
            </IconButton>
          </>
        }
      />

      <SearchField
        copy={copy}
        provider={activeProvider}
        disabled={noProviders}
        value={searchQuery}
        onChange={onSearchQueryChange}
        onSubmit={onSubmitSearch}
        onClear={onClearSearch}
        canClear={canClear}
        isSearching={isSearching}
      />

      {onlySource && (
        <span
          title={`${onlySource.display_name} · ${authText(onlySource, copy)}`}
          className="flex min-w-0 items-center gap-2 px-1 text-ui font-semibold text-fg-secondary"
        >
          {providerIcon(onlySource.id)}
          <span className="truncate">{onlySource.display_name}</span>
        </span>
      )}
      {sourceTabs.length > 1 && (
        <SegmentedControl
          className="self-start"
          items={sourceTabs}
          value={activeProvider?.id ?? ''}
          onChange={(id) => {
            if (id !== activeProvider?.id) onSelectProvider(id);
          }}
          label={copy.switchProviderLabel}
        />
      )}

      {(hasResults || isSearching) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {filterChips.map((chip) => (
            <Chip key={chip.id} pressed={filterKind === chip.id} onClick={() => onFilterChange(chip.id)}>
              {chip.label}
            </Chip>
          ))}
        </div>
      )}
    </Card>
  );
};
