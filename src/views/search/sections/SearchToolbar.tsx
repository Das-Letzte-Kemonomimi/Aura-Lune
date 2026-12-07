import React, { useCallback, useState } from 'react';
import {
  ChevronDown,
  Globe,
  HardDrive,
  Home,
  Plug,
  Search,
  X,
} from '../../../components/ui/icons';
import {
  Badge,
  Button,
  Card,
  Chip,
  IconButton,
  MenuDivider,
  MenuItem,
  Popover,
  StatusDot,
  TextField,
} from '../../../components/ui';
import type { SearchFilterKind } from '../../../hooks/useSearchIntegrations';
import type { ProviderStatus } from '../../../types/integrations';
import { resolveSearchCopy } from '../searchCopy';
import type { Translations } from '../../../i18n';

interface SearchToolbarProps {
  loc: Translations;
  enabledProviders: ProviderStatus[];
  activeProvider: ProviderStatus | null;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  filterKind: SearchFilterKind;
  onFilterChange: (kind: SearchFilterKind) => void;
  isSearching: boolean;
  hasResults: boolean;
  canGoHome: boolean;
  onGoHome: () => void;
  onSubmitSearch: () => void;
  onClearSearch: () => void;
  onSelectProvider: (providerId: string) => void;
  onOpenProvidersModal: () => void;
}

function providerIcon(providerId: string | undefined, size = 15) {
  return providerId === 'navidrome' || providerId === 'jellyfin' ? (
    <HardDrive size={size} />
  ) : (
    <Globe size={size} />
  );
}

export const SearchToolbar: React.FC<SearchToolbarProps> = React.memo(({
  loc,
  enabledProviders,
  activeProvider,
  searchQuery,
  onSearchQueryChange,
  filterKind,
  onFilterChange,
  isSearching,
  hasResults,
  canGoHome,
  onGoHome,
  onSubmitSearch,
  onClearSearch,
  onSelectProvider,
  onOpenProvidersModal,
}) => {
  const copy = resolveSearchCopy(loc);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setProviderMenuOpen(false), []);

  const filterChips: ReadonlyArray<{ id: SearchFilterKind; label: string }> = [
    { id: 'all', label: copy.filterAll },
    { id: 'track', label: copy.filterSongs },
    { id: 'album', label: copy.filterAlbums },
    { id: 'artist', label: copy.filterArtists },
    { id: 'playlist', label: copy.filterPlaylists },
  ];

  const authBadge = (() => {
    if (!activeProvider) return null;
    if (activeProvider.auth_status.kind === 'guest') {
      return <Badge tone="cyan" size="sm">{copy.guestBadge}</Badge>;
    }
    if (activeProvider.auth_status.kind === 'signed_in') {
      return (
        <Badge tone="green" size="sm">
          <StatusDot tone="green" className="size-1.5" />
          {copy.signedInBadge}
        </Badge>
      );
    }
    return <Badge tone="amber" size="sm">{copy.setupNeededBadge}</Badge>;
  })();

  const hasEnabledProviders = enabledProviders.length > 0;

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant={canGoHome ? 'tinted' : 'ghost'}
          tone={canGoHome ? 'cyan' : undefined}
          disabled={!canGoHome}
          onClick={onGoHome}
          aria-label={copy.homeBtn}
          title={copy.homeBtn}
          className="h-10 shrink-0 gap-1.5 rounded-xl px-3"
        >
          <Home size={16} />
          <span className="hidden sm:inline">{copy.homeBtn}</span>
        </Button>

        {/* Enabled providers dropdown */}
        <Popover
          open={providerMenuOpen && hasEnabledProviders}
          onClose={closeMenu}
          fixed
          matchWidth
          align="start"
          role="listbox"
          label={copy.switchProviderLabel}
          trigger={
            <Button
              type="button"
              variant="tinted"
              tone="purple"
              role="combobox"
              aria-haspopup="listbox"
              aria-expanded={providerMenuOpen}
              aria-label={copy.switchProviderLabel}
              onClick={() => {
                if (!hasEnabledProviders) {
                  onOpenProvidersModal();
                  return;
                }
                setProviderMenuOpen((prev) => !prev);
              }}
              className="h-10 shrink-0 gap-2 rounded-xl px-3"
            >
              {providerIcon(activeProvider?.id)}
              <span className="font-semibold text-fg">
                {activeProvider?.display_name ?? copy.noActiveProviderLabel}
              </span>
              {authBadge}
              <ChevronDown size={14} className="text-fg-muted" />
            </Button>
          }
        >
          {enabledProviders.map((provider) => (
            <MenuItem
              key={provider.id}
              option
              icon={providerIcon(provider.id, 14)}
              selected={provider.id === activeProvider?.id}
              onClick={() => {
                closeMenu();
                if (provider.id !== activeProvider?.id) {
                  onSelectProvider(provider.id);
                }
              }}
            >
              {provider.display_name}
            </MenuItem>
          ))}
          <MenuDivider />
          <MenuItem
            icon={<Plug size={14} />}
            onClick={() => {
              closeMenu();
              onOpenProvidersModal();
            }}
          >
            {copy.manageProvidersItem}
          </MenuItem>
        </Popover>

        {/* Main search input + Search button */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmitSearch();
          }}
          className="flex min-w-0 flex-1 items-center gap-2"
        >
          <div className="relative min-w-0 flex-1">
            <Search
              size={16}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-muted"
            />
            <TextField
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder={copy.searchPlaceholder}
              aria-label={copy.searchPlaceholder}
              disabled={!hasEnabledProviders}
              className="h-10 pr-9 pl-9"
            />
            {(searchQuery || hasResults) && (
              <IconButton
                type="button"
                size="sm"
                label={copy.clearSearch}
                onClick={onClearSearch}
                className="absolute top-1/2 right-1.5 -translate-y-1/2"
              >
                <X size={14} />
              </IconButton>
            )}
          </div>
          <Button
            type="submit"
            variant="primary"
            disabled={!hasEnabledProviders || isSearching || !searchQuery.trim()}
            className="h-10 shrink-0 px-4"
          >
            <Search size={15} />
            <span>{isSearching ? copy.searching : copy.searchBtn}</span>
          </Button>
        </form>
      </div>

      {/* Filter chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        {filterChips.map((chip) => (
          <Chip
            key={chip.id}
            pressed={filterKind === chip.id}
            tone="purple"
            onClick={() => onFilterChange(chip.id)}
          >
            {chip.label}
          </Chip>
        ))}
      </div>
    </Card>
  );
});
