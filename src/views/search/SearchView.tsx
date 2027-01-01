import React, { useCallback, useRef } from 'react';
import { AlertCircle, Globe } from '../../components/ui/icons';
import { Button, Callout, Card, EmptyState, ViewPage } from '../../components/ui';
import { errorMessage, isIpcError } from '../../api/ipc';
import { startYouTubeDownload, useActiveDownloadCount } from '../../hooks/useSearchDownloads';
import type { SearchFilterKind, useSearchIntegrations } from '../../hooks/useSearchIntegrations';
import { useSearchScrollMemory } from '../../hooks/useSearchScrollMemory';
import type { ShowMessage } from '../../hooks/useToasts';
import type { Translations } from '../../i18n';
import type { CatalogItem } from '../../types/integrations';
import { resolveSearchCopy } from './searchCopy';
import { SearchHeader } from './sections/SearchHeader';
import { BrowseCategoriesGrid } from './sections/BrowseCategoriesGrid';
import { CategoryDetailView } from './sections/CategoryDetailView';
import { CollectionDetailView } from './sections/CollectionDetailView';
import type { DownloadTarget } from './sections/DownloadButton';
import { SearchResultsSection } from './sections/SearchResultsSection';

export interface SearchViewProps {
  loc: Translations;
  /** The addresses of the playing song, see `usePlayingCatalogUris`. */
  playingUris: readonly string[];
  showMessage: ShowMessage;
  onOpenProvidersSettings: () => void;
  onOpenDownloads: () => void;
  searchManager: ReturnType<typeof useSearchIntegrations>;
}

export const SearchView: React.FC<SearchViewProps> = ({
  loc,
  playingUris,
  showMessage,
  onOpenProvidersSettings,
  onOpenDownloads,
  searchManager: search,
}) => {
  const copy = resolveSearchCopy(loc);
  const { activeProvider, startingItemId, searchResults, isSearching, selectedCategory, selectedCollection, playItems, openCollection } = search;

  const openProviders = () => {
    search.setAuthError(null);
    onOpenProvidersSettings();
  };

  const activeDownloads = useActiveDownloadCount();
  // Ids being queued right now: a second click before the job exists must not queue it twice.
  const queuingRef = useRef(new Set<string>());
  const download = (target: DownloadTarget) => {
    const queuing = queuingRef.current;
    if (queuing.has(target.id)) return;
    queuing.add(target.id);
    void startYouTubeDownload(target.kind, target.id, target.title)
      .then(
        () => showMessage(loc.downloads.addedToDownloads, false, { label: loc.downloads.showDownloads, onClick: onOpenDownloads }),
        (e: unknown) => {
          // A missing yt-dlp is already announced, with a way to install it.
          if (!isIpcError(e, 'tool_missing')) showMessage(errorMessage(e), true);
        },
      )
      .finally(() => queuing.delete(target.id));
  };

  const noProviders = !search.isLoadingProviders && search.enabledProviders.length === 0;
  const collectionOpen = selectedCollection !== null || search.isLoadingCollection;
  const resultsShown = searchResults !== null || isSearching;
  const { rootRef, startOver } = useSearchScrollMemory({
    collectionOpen,
    resultsShown,
    categoryId: selectedCategory?.id ?? null,
  });
  const changeFilter = (kind: SearchFilterKind) => {
    startOver();
    search.changeFilterKind(kind);
  };

  // Stable, so typing in the search field does not render every shelf again.
  const playItem = useCallback((item: CatalogItem) => void playItems([item], 0), [playItems]);
  const openItem = useCallback((item: CatalogItem) => void openCollection(item), [openCollection]);

  const renderPage = () => {
    if (noProviders) {
      return (
        <Card variant="panel" padding="lg">
          <EmptyState
            icon={<Globe size={26} />}
            title={copy.noProvidersEnabledTitle}
            description={copy.noProvidersEnabledDesc}
            action={
              <Button variant="primary" onClick={openProviders}>
                {copy.configureProviderBtn}
              </Button>
            }
          />
        </Card>
      );
    }
    if (collectionOpen) {
      return (
        <CollectionDetailView
          loc={loc}
          collection={search.isLoadingCollection ? null : selectedCollection}
          playingUris={playingUris}
          startingItemId={startingItemId}
          onBack={search.backFromCollection}
          onPlayTracks={(tracks, idx, wholeList) => void playItems(tracks, idx, wholeList)}
          onQueueTracks={(tracks, mode) => void search.queueItems(tracks, mode)}
          onPlaylistChanged={() => {
            if (!selectedCollection) return;
            const { id, provider_id, kind, title } = selectedCollection;
            openItem({ id, provider_id, kind, title, subtitle: null, album: null, duration_ms: null, cover_url: null, explicit: false, browse_params: null });
            // The home shelves list playlists by name, so they need the new state too.
            void search.retryBrowse();
          }}
          onPlaylistDeleted={() => {
            search.backFromCollection();
            void search.retryBrowse();
          }}
          onDownload={download}
          showMessage={showMessage}
        />
      );
    }
    if (resultsShown) {
      return (
        <SearchResultsSection
          loc={loc}
          results={isSearching ? null : searchResults}
          filterKind={search.filterKind}
          isLoadingMore={search.isLoadingMore}
          loadMoreFailed={search.loadMoreFailed}
          onLoadMore={search.loadMoreResults}
          playingUris={playingUris}
          startingItemId={startingItemId}
          onPlayTrack={(tracks, idx) => void playItems(tracks, idx)}
          onPlaySingle={playItem}
          onQueueItems={(items, mode) => void search.queueItems(items, mode)}
          onOpenCollection={openItem}
          onDownload={download}
          onShowAll={changeFilter}
        />
      );
    }
    if (selectedCategory) {
      return (
        <CategoryDetailView
          loc={loc}
          category={selectedCategory}
          sections={search.categorySections}
          isLoading={search.isLoadingCategoryDetail}
          onBack={search.backFromCategory}
          onPlayItem={playItem}
          onOpenCollection={openItem}
        />
      );
    }
    return (
      <BrowseCategoriesGrid
        loc={loc}
        activeProvider={activeProvider}
        categories={search.categories}
        userLibrarySections={search.userLibrarySections}
        isLoading={search.isLoadingCategories}
        isLoadingCovers={search.isLoadingCategoryCovers}
        browseError={search.browseError}
        onSelectCategory={(cat) => void search.openCategory(cat)}
        onPlayItem={playItem}
        onOpenCollection={openItem}
        onOpenProviders={openProviders}
        onRetryBrowse={() => void search.retryBrowse()}
      />
    );
  };

  return (
    <ViewPage ref={rootRef}>
      <SearchHeader
        loc={loc}
        enabledProviders={search.enabledProviders}
        activeProvider={activeProvider}
        noProviders={noProviders}
        searchQuery={search.searchQuery}
        onSearchQueryChange={search.setSearchQuery}
        filterKind={search.filterKind}
        onFilterChange={changeFilter}
        isSearching={isSearching}
        // Results under an open page are out of sight, and so are their filters.
        hasResults={searchResults !== null && !collectionOpen}
        onSubmitSearch={(query) => {
          startOver();
          // The picked text goes to the search itself: the field's new value is not there yet.
          if (query !== undefined) search.setSearchQuery(query);
          void search.runSearch(query);
        }}
        onClearSearch={search.clearSearch}
        onSelectProvider={(id) => {
          startOver();
          void search.selectProvider(id);
        }}
        onOpenProviders={openProviders}
        activeDownloads={activeDownloads}
        onOpenDownloads={onOpenDownloads}
      />

      {activeProvider?.limitation && activeProvider.limitation.severity !== 'info' && (
        <Callout
          tone={activeProvider.limitation.severity === 'blocked' ? 'red' : 'amber'}
          icon={<AlertCircle size={16} />}
        >
          {activeProvider.limitation.summary}
        </Callout>
      )}

      {renderPage()}
    </ViewPage>
  );
};
