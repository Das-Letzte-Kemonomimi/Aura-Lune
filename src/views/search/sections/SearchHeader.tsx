import React from 'react';
import { Globe, HardDrive, Search, Settings, X } from '../../../components/ui/icons';
import {
  Card,
  Chip,
  IconButton,
  SegmentedControl,
  Spinner,
  StatusDot,
  TextField,
  type SegmentedItem,
} from '../../../components/ui';
import type { SearchFilterKind } from '../../../hooks/useSearchIntegrations';
import type { ProviderStatus } from '../../../types/integrations';
import { resolveSearchCopy, type SearchCopy } from '../searchCopy';
import type { Translations } from '../../../i18n';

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
  onSubmitSearch: () => void;
  onClearSearch: () => void;
  onSelectProvider: (providerId: string) => void;
  onOpenProviders: () => void;
}

function providerIcon(providerId: string) {
  return providerId === 'navidrome' || providerId === 'jellyfin' ? <HardDrive size={15} /> : <Globe size={15} />;
}

/** Sign-in state of a source: its words, and the dot colour when it is worth a dot. */
function authState(provider: ProviderStatus, copy: SearchCopy): { text: string; tone?: 'green' | 'amber' } {
  if (provider.auth_status.kind === 'guest') return { text: copy.guestBadge };
  if (provider.auth_status.kind === 'signed_in') return { text: copy.signedInBadge, tone: 'green' };
  return { text: copy.setupNeededBadge, tone: 'amber' };
}

/** Top of the Search tab: the search field, the sources to search in and the result filters. */
export const SearchHeader: React.FC<SearchHeaderProps> = React.memo(({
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

  const sourceTabs: SegmentedItem<string>[] = enabledProviders.map((provider) => {
    const state = authState(provider, copy);
    return {
      value: provider.id,
      icon: providerIcon(provider.id),
      title: `${provider.display_name} · ${state.text}`,
      label: (
        <>
          {provider.display_name}
          {state.tone && <StatusDot tone={state.tone} label={state.text} className="size-1.5" />}
        </>
      ),
    };
  });
  const onlySource = enabledProviders.length === 1 ? enabledProviders[0] : null;

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-3">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmitSearch();
        }}
        className="relative"
      >
        <Search size={18} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-fg-muted" />
        <TextField
          autoFocus
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !canClear) return;
            e.preventDefault();
            e.stopPropagation();
            onClearSearch();
          }}
          placeholder={copy.searchPlaceholder}
          aria-label={copy.searchPlaceholder}
          disabled={noProviders}
          className="h-12 rounded-xl pr-12 pl-11 text-md"
        />
        <span className="absolute top-1/2 right-2.5 flex -translate-y-1/2 items-center">
          {isSearching ? (
            <Spinner size="md" label={copy.searching} className="mr-1.5" />
          ) : (
            canClear && (
              <IconButton size="sm" label={copy.clearSearch} onClick={onClearSearch}>
                <X />
              </IconButton>
            )
          )}
        </span>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        {onlySource ? (
          <span
            title={`${onlySource.display_name} · ${authState(onlySource, copy).text}`}
            className="flex min-w-0 items-center gap-2 px-1 text-ui font-semibold text-fg-secondary"
          >
            {providerIcon(onlySource.id)}
            <span className="truncate">{onlySource.display_name}</span>
          </span>
        ) : (
          sourceTabs.length > 0 && (
            <SegmentedControl
              items={sourceTabs}
              value={activeProvider?.id ?? ''}
              onChange={(id) => {
                if (id !== activeProvider?.id) onSelectProvider(id);
              }}
              label={copy.switchProviderLabel}
            />
          )
        )}
        <IconButton size="toolbar" label={copy.providersTitle} onClick={onOpenProviders} className="ml-auto">
          <Settings />
        </IconButton>
      </div>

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
});
