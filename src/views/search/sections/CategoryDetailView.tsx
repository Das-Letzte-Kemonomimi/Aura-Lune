import React from 'react';
import { ArrowLeft, Sparkles } from '../../../components/ui/icons';
import { Button, Card, EmptyState, PageHeader, Skeleton } from '../../../components/ui';
import type { BrowseCategory, BrowseSection, CatalogItem } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { resolveSearchCopy } from '../searchCopy';
import { CatalogCarousel } from './CatalogCarousel';

interface CategoryDetailViewProps {
  loc: Translations;
  category: BrowseCategory;
  sections: BrowseSection[];
  isLoading: boolean;
  onBack: () => void;
  onPlayItem: (item: CatalogItem) => void;
  onOpenCollection: (item: CatalogItem) => void;
}

export const CategoryDetailView: React.FC<CategoryDetailViewProps> = React.memo(({
  loc,
  category,
  sections,
  isLoading,
  onBack,
  onPlayItem,
  onOpenCollection,
}) => {
  const copy = resolveSearchCopy(loc);

  return (
    <div className="flex flex-col gap-5 motion-safe:animate-fade-in">
      <Card variant="panel" padding="md">
        <PageHeader
          icon={<Sparkles size={20} />}
          title={category.title}
          actions={
            <Button variant="tinted" tone="cyan" onClick={onBack}>
              <ArrowLeft size={15} />
              {copy.backBtn}
            </Button>
          }
        />
      </Card>

      {isLoading ? (
        <div className="flex flex-col gap-4">
          {Array.from({ length: 3 }).map((_, sIdx) => (
            <Card key={sIdx} variant="panel" padding="md" className="flex flex-col gap-3">
              <Skeleton className="h-5 w-40 rounded-md" />
              <div className="flex gap-3 overflow-hidden">
                {Array.from({ length: 6 }).map((__, cIdx) => (
                  <div key={cIdx} className="flex w-40 shrink-0 flex-col gap-2">
                    <Skeleton className="aspect-square w-full rounded-xl" />
                    <Skeleton className="h-3.5 w-32 rounded-md" />
                    <Skeleton className="h-3 w-24 rounded-md" />
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      ) : sections.length === 0 ? (
        <Card variant="panel" padding="lg">
          <EmptyState
            icon={<Sparkles size={22} />}
            title={copy.noResultsTitle}
            description={copy.noResultsDesc}
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-5">
          {sections.map((section) => (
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
      )}
    </div>
  );
});
