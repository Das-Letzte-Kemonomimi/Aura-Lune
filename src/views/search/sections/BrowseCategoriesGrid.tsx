import React, { useMemo } from 'react';
import { Disc, Globe, HardDrive, Sparkles } from '../../../components/ui/icons';
import { Button, Card, EmptyState, SectionHeader, Skeleton } from '../../../components/ui';
import type { BrowseCategory, BrowseSection, CatalogItem, ProviderStatus } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { resolveSearchCopy } from '../searchCopy';
import { CatalogCarousel } from './CatalogCarousel';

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

const TILE_ACCENT_STYLES = [
  {
    thumb: 'bg-accent-purple/20 text-accent-purple border-accent-purple/45',
    border: 'border-accent-purple/45 border-t-accent-purple hover:border-accent-purple hover:shadow-halo-sm hover:shadow-accent-purple/25',
    scrim: 'from-accent-purple/55 via-accent-purple/15',
    tone: 'purple' as const,
  },
  {
    thumb: 'bg-accent-pink/20 text-accent-pink border-accent-pink/45',
    border: 'border-accent-pink/45 border-t-accent-pink hover:border-accent-pink hover:shadow-halo-sm hover:shadow-accent-pink/25',
    scrim: 'from-accent-pink/55 via-accent-pink/15',
    tone: 'pink' as const,
  },
  {
    thumb: 'bg-accent-cyan/20 text-accent-cyan border-accent-cyan/45',
    border: 'border-accent-cyan/45 border-t-accent-cyan hover:border-accent-cyan hover:shadow-halo-sm hover:shadow-accent-cyan/25',
    scrim: 'from-accent-cyan/55 via-accent-cyan/15',
    tone: 'cyan' as const,
  },
  {
    thumb: 'bg-accent-amber/20 text-accent-amber border-accent-amber/45',
    border: 'border-accent-amber/45 border-t-accent-amber hover:border-accent-amber hover:shadow-halo-sm hover:shadow-accent-amber/25',
    scrim: 'from-accent-amber/55 via-accent-amber/15',
    tone: 'amber' as const,
  },
  {
    thumb: 'bg-accent-green/20 text-accent-green border-accent-green/45',
    border: 'border-accent-green/45 border-t-accent-green hover:border-accent-green hover:shadow-halo-sm hover:shadow-accent-green/25',
    scrim: 'from-accent-green/55 via-accent-green/15',
    tone: 'green' as const,
  },
] as const;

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
          <SectionHeader
            icon={<Sparkles size={16} />}
            tone="purple"
            title={copy.browseAllTitle}
          />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3.5">
            {Array.from({ length: 12 }).map((_, idx) => (
              <Card key={idx} padding="none" className="flex flex-col gap-2.5 rounded-2xl border-t-4 p-2.5">
                <Skeleton className="aspect-square w-full rounded-xl" />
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
            <Button variant="tinted" tone="cyan" onClick={onRetryBrowse}>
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

  let runningIndex = 0;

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

      {groupedSections.map((group, groupIdx) => {
        const headerTone = TILE_ACCENT_STYLES[groupIdx % TILE_ACCENT_STYLES.length].tone;
        return (
          <Card key={group.title} variant="panel" padding="md" className="flex flex-col gap-3.5">
            <SectionHeader
              icon={<Sparkles size={16} />}
              tone={headerTone}
              title={group.title}
            />

            <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3.5">
              {group.items.map((cat) => {
                const style = TILE_ACCENT_STYLES[runningIndex++ % TILE_ACCENT_STYLES.length];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onSelectCategory(cat)}
                    style={cat.accent_color ? cssVars({ '--cat-accent': cat.accent_color }) : undefined}
                    className={cn(
                      'group flex cursor-pointer flex-col gap-2.5 rounded-2xl border border-t-4 bg-card p-2.5 text-left transition-colors hover:bg-surface-hover',
                      cat.accent_color
                        ? 'border-(--cat-accent)/55 border-t-(--cat-accent) hover:border-(--cat-accent)'
                        : style.border,
                    )}
                  >
                    <div
                      className={cn(
                        'relative aspect-square w-full overflow-hidden rounded-xl border bg-cover-placeholder',
                        style.thumb,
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
                      <div
                        className={cn(
                          'pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-linear-to-t to-transparent opacity-65',
                          style.scrim,
                        )}
                      />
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
