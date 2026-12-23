import React, { useMemo } from 'react';
import { Disc, Globe, HardDrive, Sparkles } from '../../../components/ui/icons';
import { Button, Card, EmptyState, Skeleton } from '../../../components/ui';
import type { BrowseCategory, BrowseSection, CatalogItem, ProviderStatus } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { resolveSearchCopy } from '../searchCopy';
import { CatalogCarousel } from './CatalogCarousel';
import { CatalogSectionHeader } from './CatalogSectionHeader';

interface BrowseCategoriesGridProps {
  loc: Translations;
  activeProvider: ProviderStatus | null;
  categories: BrowseCategory[];
  userLibrarySections?: BrowseSection[];
  isLoading: boolean;
  isLoadingCovers?: boolean;
  browseError: string | null;
  onSelectCategory: (category: BrowseCategory) => void;
  onPlayItem?: (item: CatalogItem) => void;
  onOpenCollection?: (item: CatalogItem) => void;
  onOpenProvidersModal: () => void;
  onRetryBrowse: () => void;
}

export const BrowseCategoriesGrid: React.FC<BrowseCategoriesGridProps> = React.memo(({
  loc,
  activeProvider,
  categories,
  userLibrarySections = [],
  isLoading,
  isLoadingCovers = false,
  browseError,
  onSelectCategory,
  onPlayItem,
  onOpenCollection,
  onOpenProvidersModal,
  onRetryBrowse,
}) => {
  const copy = resolveSearchCopy(loc);

  const groupedSections = useMemo(() => {
    const groups: Array<{ title: string; items: BrowseCategory[] }> = [];
    const byTitle = new Map<string, { title: string; items: BrowseCategory[] }>();
    for (const cat of categories) {
      const headline = cat.section?.trim() || copy.browseAllTitle;
      let group = byTitle.get(headline);
      if (!group) {
        group = { title: headline, items: [] };
        byTitle.set(headline, group);
        groups.push(group);
      }
      group.items.push(cat);
    }
    return groups;
  }, [categories, copy.browseAllTitle]);

  if (activeProvider?.auth_status.kind === 'signed_out') {
    return (
      <Card variant="panel" padding="lg">
        <EmptyState
          icon={
            activeProvider.id === 'navidrome' || activeProvider.id === 'jellyfin' ? (
              <HardDrive size={26} />
            ) : (
              <Globe size={26} />
            )
          }
          title={copy.providerNotConnectedTitle}
          description={activeProvider.limitation?.summary || copy.providerNotConnectedDesc}
          action={
            <Button variant="primary" onClick={onOpenProvidersModal}>
              {copy.configureProviderBtn}
            </Button>
          }
        />
      </Card>
    );
  }

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        {userLibrarySections.length > 0 && onPlayItem && onOpenCollection && (
          <div className="flex flex-col gap-3">
            {userLibrarySections.map((sec) => (
              <CatalogCarousel
                key={sec.id}
                loc={loc}
                title={sec.title}
                items={sec.items}
                onPlayItem={onPlayItem}
                onOpenCollection={onOpenCollection}
              />
            ))}
          </div>
        )}
        <Card variant="panel" padding="md" className="flex flex-col gap-3.5">
          <CatalogSectionHeader icon={<Sparkles size={18} />} title={copy.browseAllTitle} />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3.5">
            {Array.from({ length: 12 }).map((_, idx) => (
              <Card key={idx} padding="none" className="flex flex-col gap-2.5 p-2.5">
                <Skeleton className="aspect-square w-full rounded-lg" />
                <Skeleton className="h-4 w-24 rounded-md" />
              </Card>
            ))}
          </div>
        </Card>
      </div>
    );
  }

  if (browseError) {
    return (
      <Card variant="panel" padding="lg">
        <EmptyState
          icon={<Sparkles size={22} />}
          title={copy.browseFailedTitle}
          description={browseError}
          action={
            <Button variant="secondary" onClick={onRetryBrowse}>
              {copy.retryBtn}
            </Button>
          }
        />
      </Card>
    );
  }

  if (categories.length === 0) {
    return (
      <Card variant="panel" padding="lg">
        <EmptyState
          icon={<Sparkles size={22} />}
          title={copy.noCategoriesTitle}
          description={copy.noCategoriesDesc}
        />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {userLibrarySections.length > 0 && onPlayItem && onOpenCollection && (
        <div className="flex flex-col gap-3">
          {userLibrarySections.map((sec) => (
            <CatalogCarousel
              key={sec.id}
              loc={loc}
              title={sec.title}
              items={sec.items}
              onPlayItem={onPlayItem}
              onOpenCollection={onOpenCollection}
            />
          ))}
        </div>
      )}

      {groupedSections.map((group) => {
        return (
          <Card key={group.title} variant="panel" padding="md" className="flex flex-col gap-3.5">
            <CatalogSectionHeader icon={<Sparkles size={18} />} title={group.title} />

            <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3.5">
              {group.items.map((cat) => {
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onSelectCategory(cat)}
                    style={cat.accent_color ? cssVars({ '--cat-accent': cat.accent_color }) : undefined}
                    className="group flex cursor-pointer flex-col gap-2.5 rounded-xl bg-card p-2.5 text-left hover:bg-surface-hover"
                  >
                    <div
                      // The provider's own colour stands in for missing artwork.
                      className={cn(
                        'relative aspect-square w-full overflow-hidden rounded-lg text-fg-muted',
                        cat.accent_color ? 'bg-(--cat-accent)/35' : 'bg-cover-placeholder',
                      )}
                    >
                      {cat.cover_url ? (
                        <img
                          src={cat.cover_url}
                          alt={cat.title}
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          className="absolute inset-0 size-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105"
                        />
                      ) : isLoadingCovers ? (
                        <Skeleton className="absolute inset-0 size-full rounded-none opacity-65" />
                      ) : (
                        <div className="flex size-full items-center justify-center">
                          <Disc size={34} />
                        </div>
                      )}
                    </div>

                    <h4
                      className="line-clamp-2 min-w-0 px-0.5 text-ui leading-tight font-bold text-fg"
                      title={cat.title}
                    >
                      {cat.title}
                    </h4>
                  </button>
                );
              })}
            </div>
          </Card>
        );
      })}
    </div>
  );
});
