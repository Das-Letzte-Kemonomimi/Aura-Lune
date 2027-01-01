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
  userLibrarySections: BrowseSection[];
  isLoading: boolean;
  isLoadingCovers: boolean;
  browseError: string | null;
  onSelectCategory: (category: BrowseCategory) => void;
  onPlayItem: (item: CatalogItem) => void;
  onOpenCollection: (item: CatalogItem) => void;
  onOpenProviders: () => void;
  onRetryBrowse: () => void;
}

export const BrowseCategoriesGrid: React.FC<BrowseCategoriesGridProps> = ({
  loc,
  activeProvider,
  categories,
  userLibrarySections,
  isLoading,
  isLoadingCovers,
  browseError,
  onSelectCategory,
  onPlayItem,
  onOpenCollection,
  onOpenProviders,
  onRetryBrowse,
}) => {
  const copy = resolveSearchCopy(loc);

  const groups = useMemo(() => {
    const byHeadline = new Map<string, BrowseCategory[]>();
    for (const category of categories) {
      const headline = category.section?.trim() || copy.browseAllTitle;
      const group = byHeadline.get(headline);
      if (group) group.push(category);
      else byHeadline.set(headline, [category]);
    }
    return [...byHeadline];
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
            <Button variant="primary" onClick={onOpenProviders}>
              {copy.configureProviderBtn}
            </Button>
          }
        />
      </Card>
    );
  }

  const shelves = userLibrarySections.length > 0 && (
    <div className="flex flex-col gap-3">
      {userLibrarySections.map((section) => (
        <CatalogCarousel
          key={section.id}
          loc={loc}
          title={section.title}
          items={section.items}
          onPlayItem={onPlayItem}
          onOpenCollection={onOpenCollection}
        />
      ))}
    </div>
  );

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        {shelves}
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
      {shelves}

      {groups.map(([headline, items]) => (
        <Card key={headline} variant="panel" padding="md" className="flex flex-col gap-3.5">
          <CatalogSectionHeader icon={<Sparkles size={18} />} title={headline} />

          <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3.5">
            {items.map((category) => (
              <CategoryTile key={category.id} category={category} isLoadingCover={isLoadingCovers} onSelect={onSelectCategory} />
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
};

interface CategoryTileProps {
  category: BrowseCategory;
  isLoadingCover: boolean;
  onSelect: (category: BrowseCategory) => void;
}

/** Artwork and name of a genre or mood. */
function CategoryTile({ category, isLoadingCover, onSelect }: CategoryTileProps) {
  return (
    <button
      type="button"
      onClick={() => onSelect(category)}
      style={category.accent_color ? cssVars({ '--cat-accent': category.accent_color }) : undefined}
      className="group flex cursor-pointer flex-col gap-2.5 rounded-xl bg-card p-2.5 text-left hover:bg-surface-hover"
    >
      <div
        // The provider's own colour stands in for missing artwork.
        className={cn(
          'relative aspect-square w-full overflow-hidden rounded-lg text-fg-muted',
          category.accent_color ? 'bg-(--cat-accent)/35' : 'bg-cover-placeholder',
        )}
      >
        {category.cover_url ? (
          <img
            src={category.cover_url}
            alt={category.title}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="absolute inset-0 size-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105"
          />
        ) : isLoadingCover ? (
          <Skeleton className="absolute inset-0 size-full rounded-none opacity-65" />
        ) : (
          <div className="flex size-full items-center justify-center">
            <Disc size={34} />
          </div>
        )}
      </div>

      <h4 className="line-clamp-2 min-w-0 px-0.5 text-ui leading-tight font-bold text-fg" title={category.title}>
        {category.title}
      </h4>
    </button>
  );
}
