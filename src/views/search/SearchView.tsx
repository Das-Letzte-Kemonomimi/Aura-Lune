import React, { useState } from 'react';
import { AlertCircle, Globe } from '../../components/ui/icons';
import { Button, Callout, Card, EmptyState, ViewPage } from '../../components/ui';
import { useSearchIntegrations, type SearchFilterKind } from '../../hooks/useSearchIntegrations';
import { useSearchScrollMemory } from '../../hooks/useSearchScrollMemory';
import type { Translations } from '../../i18n';
import { resolveSearchCopy } from './searchCopy';
import { toMegabytes } from '../../utils/fileSizeFormat';
import { fmt } from '../../utils/fmt';
import { SearchHeader } from './sections/SearchHeader';
import { BrowseCategoriesGrid } from './sections/BrowseCategoriesGrid';
import { CategoryDetailView } from './sections/CategoryDetailView';
import { CollectionDetailView } from './sections/CollectionDetailView';
import { SearchResultsSection } from './sections/SearchResultsSection';
import { ProvidersModal } from './sections/ProvidersModal';

export interface SearchViewProps {
  loc: Translations;
  currentPlayingUri?: string | null;
  refreshQueue?: () => Promise<void>;
  refreshStatus?: () => Promise<void>;
  showMessage?: (msg: string, isError?: boolean) => void;
  onOpenProvidersSettings?: () => void;
  searchManager?: ReturnType<typeof useSearchIntegrations>;
}

export const SearchView: React.FC<SearchViewProps> = ({
  loc,
  currentPlayingUri,
  refreshQueue,
  refreshStatus,
  showMessage,
  onOpenProvidersSettings,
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
        onSubmitSearch={() => {
          startOver();
          void runSearch();
        }}
        onClearSearch={clearSearch}
        onSelectProvider={(id) => {
          startOver();
          void selectProvider(id);
        }}
        onOpenProviders={openProviders}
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
          currentPlayingUri={currentPlayingUri}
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
          currentPlayingUri={currentPlayingUri}
          startingItemId={startingItemId}
          onPlayTrack={(tracks, idx) => void playItems(tracks, idx)}
          onPlaySingle={(item) => void playItems([item], 0)}
          onQueueItems={(items, mode) => void queueItems(items, mode)}
          onOpenCollection={(item) => void openCollection(item)}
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
