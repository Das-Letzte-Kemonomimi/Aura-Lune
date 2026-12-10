import React, { useState } from 'react';
import { AlertCircle, Globe, HardDrive, Search } from '../../components/ui/icons';
import { Badge, Button, Callout, Card, EmptyState, PageHeader, ViewPage } from '../../components/ui';
import { useSearchIntegrations } from '../../hooks/useSearchIntegrations';
import type { Translations } from '../../i18n';
import { resolveSearchCopy } from './searchCopy';
import { fmt } from '../../utils/fmt';
import { SearchToolbar } from './sections/SearchToolbar';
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
    canGoHome,
    isSubmittingAuth,
    isStartingPlayback,
    authError,
    setAuthError,
    refreshProviders,
    selectProvider,
    toggleProviderEnabled,
    runSearch,
    clearSearch,
    goHome,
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
    const mb = (freed / (1024 * 1024)).toFixed(1);
    showMessage?.(fmt(copy.clearedCacheMsg, mb));
  };

  return (
    <ViewPage>
      <Card variant="panel" padding="md">
        <PageHeader
          icon={<Search />}
          title={
            <span className="flex flex-wrap items-center gap-2.5">
              {copy.title}
              {activeProvider && (
                <Badge tone="cyan">
                  {activeProvider.id === 'navidrome' || activeProvider.id === 'jellyfin' ? (
                    <HardDrive size={12} />
                  ) : (
                    <Globe size={12} />
                  )}{' '}
                  {activeProvider.display_name}
                </Badge>
              )}
              {isStartingPlayback && (
                <Badge tone="purple" size="sm">
                  {copy.preparingPlayback}
                </Badge>
              )}
            </span>
          }
          description={copy.subtitle}
          actions={
            <Button variant="tinted" tone="purple" onClick={openProviders}>
              {copy.providersTitle}
            </Button>
          }
        />
      </Card>

      {activeProvider?.limitation && activeProvider.limitation.severity !== 'info' && (
        <Callout
          tone={activeProvider.limitation.severity === 'blocked' ? 'red' : 'amber'}
          icon={<AlertCircle size={16} />}
        >
          {activeProvider.limitation.summary}
        </Callout>
      )}

      <SearchToolbar
        loc={loc}
        enabledProviders={enabledProviders}
        activeProvider={activeProvider}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        filterKind={filterKind}
        onFilterChange={changeFilterKind}
        isSearching={isSearching}
        hasResults={Boolean(searchResults)}
        canGoHome={canGoHome}
        onGoHome={goHome}
        onSubmitSearch={() => void runSearch()}
        onClearSearch={clearSearch}
        onSelectProvider={(id) => void selectProvider(id)}
        onOpenProvidersModal={openProviders}
      />

      {!isLoadingProviders && enabledProviders.length === 0 ? (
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
      ) : selectedCollection || isLoadingCollection ? (
        <CollectionDetailView
          loc={loc}
          collection={selectedCollection}
          isLoading={isLoadingCollection}
          currentPlayingUri={currentPlayingUri}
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
          isLoading={isSearching}
          currentPlayingUri={currentPlayingUri}
          onPlayTrack={(tracks, idx) => void playItems(tracks, idx)}
          onPlaySingle={(item) => void playItems([item], 0)}
          onQueueItems={(items, mode) => void queueItems(items, mode)}
          onOpenCollection={(item) => void openCollection(item)}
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
