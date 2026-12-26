import React, { useRef, useState } from 'react';
import { AlertCircle, Globe } from '../../components/ui/icons';
import { Button, Callout, Card, EmptyState, ViewPage } from '../../components/ui';
import { errorMessage, isIpcError } from '../../api/ipc';
import { startYouTubeDownload, useActiveDownloadCount } from '../../hooks/useSearchDownloads';
import { useSearchIntegrations, type SearchFilterKind } from '../../hooks/useSearchIntegrations';
import { useSearchScrollMemory } from '../../hooks/useSearchScrollMemory';
import type { ShowMessage } from '../../hooks/useToasts';
import type { Translations } from '../../i18n';
import { resolveSearchCopy } from './searchCopy';
import { toMegabytes } from '../../utils/fileSizeFormat';
import { fmt } from '../../utils/fmt';
import { SearchHeader } from './sections/SearchHeader';
import { BrowseCategoriesGrid } from './sections/BrowseCategoriesGrid';
import { CategoryDetailView } from './sections/CategoryDetailView';
import { CollectionDetailView } from './sections/CollectionDetailView';
import type { DownloadTarget } from './sections/DownloadButton';
import { SearchResultsSection } from './sections/SearchResultsSection';
import { ProvidersModal } from './sections/ProvidersModal';

export interface SearchViewProps {
  loc: Translations;
  /** The addresses of the playing song, see `usePlayingCatalogUris`. */
  playingUris?: readonly string[];
  refreshQueue?: () => Promise<void>;
  refreshStatus?: () => Promise<void>;
  showMessage?: ShowMessage;
  onOpenProvidersSettings?: () => void;
  /** Opens the Downloads tab; without it the header has no Downloads button. */
  onOpenDownloads?: () => void;
  searchManager?: ReturnType<typeof useSearchIntegrations>;
}

export const SearchView: React.FC<SearchViewProps> = ({
  loc,
  playingUris,
  refreshQueue,
  refreshStatus,
  showMessage,
  onOpenProvidersSettings,
  onOpenDownloads,
  searchManager,
}) => {
  const copy = resolveSearchCopy(loc);
  const [isProvidersOpen, setIsProvidersOpen] = useState(false);

  const localSearch = useSearchIntegrations({
    enabled: !searchManager,
    refreshQueue,
    refreshStatus,
    showMessage,
  });

  const {
    providers,
    enabledProviders,
    activeProvider,
    cacheStats,
    toolsStatus,
    isLoadingProviders,
    searchQuery,
    setSearchQuery,
    filterKind,
    changeFilterKind,
    searchResults,
    isSearching,
    isLoadingMore,
    loadMoreFailed,
    loadMoreResults,
    categories,
    userLibrarySections,
    isLoadingCategories,
    isLoadingCategoryCovers,
    browseError,
    selectedCategory,
    categorySections,
    isLoadingCategoryDetail,
    selectedCollection,
    isLoadingCollection,
    isSubmittingAuth,
    startingItemId,
    authError,
    setAuthError,
    refreshProviders,
    selectProvider,
    toggleProviderEnabled,
    runSearch,
    clearSearch,
    retryBrowse,
    openCategory,
    backFromCategory,
    openCollection,
    backFromCollection,
    playItems,
    queueItems,
    configureNavidrome,
    configureJellyfin,
    signInYouTube,
    openYouTubeBrowserAuth,
    importYouTubeFromBrowser,
    signOutProvider,
    switchToGuestMode,
    updateCacheSettings,
    clearStreamCache,
    youtubeQuality,
    updateYouTubeQuality,
  } = searchManager ?? localSearch;

  const openProviders = () => {
    setAuthError(null);
    if (onOpenProvidersSettings) {
      onOpenProvidersSettings();
      return;
    }
    setIsProvidersOpen(true);
  };

  const handleClearStreamCache = async (): Promise<void> => {
    const freed = await clearStreamCache();
    showMessage?.(fmt(copy.clearedCacheMsg, toMegabytes(freed, 1)));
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
        () => {
          const show = onOpenDownloads && { label: loc.downloads.showDownloads, onClick: onOpenDownloads };
          showMessage?.(loc.downloads.addedToDownloads, false, show || undefined);
        },
        (e: unknown) => {
          // A missing yt-dlp is already announced, with a way to install it.
          if (!isIpcError(e, 'tool_missing')) showMessage?.(errorMessage(e), true);
        },
      )
      .finally(() => queuing.delete(target.id));
  };

  const noProviders = !isLoadingProviders && enabledProviders.length === 0;
  const collectionOpen = Boolean(selectedCollection || isLoadingCollection);
  const { rootRef, startOver } = useSearchScrollMemory({
    collectionOpen,
    resultsShown: Boolean(searchResults || isSearching),
    categoryId: selectedCategory?.id ?? null,
  });
  const changeFilter = (kind: SearchFilterKind) => {
    startOver();
    changeFilterKind(kind);
  };

  return (
    <ViewPage ref={rootRef}>
      <SearchHeader
        loc={loc}
        enabledProviders={enabledProviders}
        activeProvider={activeProvider}
        noProviders={noProviders}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        filterKind={filterKind}
        onFilterChange={changeFilter}
        isSearching={isSearching}
        // Results under an open page are out of sight, and so are their filters.
        hasResults={Boolean(searchResults) && !collectionOpen}
        onSubmitSearch={(query) => {
          startOver();
          // The picked text goes to the search itself: the field's new value is not there yet.
          if (query !== undefined) setSearchQuery(query);
          void runSearch(query);
        }}
        onClearSearch={clearSearch}
        onSelectProvider={(id) => {
          startOver();
          void selectProvider(id);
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

      {noProviders ? (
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
      ) : collectionOpen ? (
        <CollectionDetailView
          loc={loc}
          collection={selectedCollection}
          isLoading={isLoadingCollection}
          playingUris={playingUris}
          startingItemId={startingItemId}
          onBack={backFromCollection}
          onPlayTracks={(tracks, idx, wholeList) => void playItems(tracks, idx, wholeList)}
          onQueueTracks={(tracks, mode) => void queueItems(tracks, mode)}
          onPlaylistChanged={() => {
            if (!selectedCollection) return;
            const { id, provider_id, kind, title } = selectedCollection;
            void openCollection({ id, provider_id, kind, title, subtitle: null, album: null, duration_ms: null, cover_url: null, explicit: false, browse_params: null });
            // The home shelves list playlists by name, so they need the new state too.
            void retryBrowse();
          }}
          onPlaylistDeleted={() => {
            backFromCollection();
            void retryBrowse();
          }}
          onDownload={download}
          showMessage={showMessage}
        />
      ) : searchResults || isSearching ? (
        <SearchResultsSection
          loc={loc}
          results={
            searchResults ?? {
              provider_id: activeProvider?.id ?? 'youtube',
              query: searchQuery,
              items: [],
            }
          }
          filterKind={filterKind}
          isLoading={isSearching}
          isLoadingMore={isLoadingMore}
          loadMoreFailed={loadMoreFailed}
          onLoadMore={loadMoreResults}
          playingUris={playingUris}
          startingItemId={startingItemId}
          onPlayTrack={(tracks, idx) => void playItems(tracks, idx)}
          onPlaySingle={(item) => void playItems([item], 0)}
          onQueueItems={(items, mode) => void queueItems(items, mode)}
          onOpenCollection={(item) => void openCollection(item)}
          onDownload={download}
          onShowAll={changeFilter}
        />
      ) : selectedCategory ? (
        <CategoryDetailView
          loc={loc}
          category={selectedCategory}
          sections={categorySections}
          isLoading={isLoadingCategoryDetail}
          onBack={backFromCategory}
          onPlayItem={(item) => void playItems([item], 0)}
          onOpenCollection={(item) => void openCollection(item)}
        />
      ) : (
        <BrowseCategoriesGrid
          loc={loc}
          activeProvider={activeProvider}
          categories={categories}
          userLibrarySections={userLibrarySections}
          isLoading={isLoadingCategories}
          isLoadingCovers={isLoadingCategoryCovers}
          browseError={browseError}
          onSelectCategory={(cat) => void openCategory(cat)}
          onPlayItem={(item) => void playItems([item], 0)}
          onOpenCollection={(item) => void openCollection(item)}
          onOpenProvidersModal={openProviders}
          onRetryBrowse={() => void (retryBrowse ? retryBrowse() : refreshProviders())}
        />
      )}

      {isProvidersOpen && (
        <ProvidersModal
          onClose={() => setIsProvidersOpen(false)}
          loc={loc}
          providers={providers}
          activeProvider={activeProvider}
          isSubmitting={isSubmittingAuth}
          authError={authError}
          onClearError={() => setAuthError(null)}
          onToggleProviderEnabled={toggleProviderEnabled}
          onSignInYouTube={signInYouTube}
          onOpenYouTubeBrowserAuth={openYouTubeBrowserAuth}
          onImportYouTubeBrowserCookies={importYouTubeFromBrowser}
          onConfigureNavidrome={configureNavidrome}
          onConfigureJellyfin={configureJellyfin}
          onSignOutProvider={signOutProvider}
          onSwitchToGuestMode={switchToGuestMode}
          cacheStats={cacheStats}
          toolsStatus={toolsStatus}
          onUpdateCacheSettings={updateCacheSettings}
          youtubeQuality={youtubeQuality}
          onChangeYouTubeQuality={updateYouTubeQuality}
          onClearStreamCache={handleClearStreamCache}
        />
      )}
    </ViewPage>
  );
};
