import { LoadingStatus, PanelSkeleton, SectionHeaderSkeleton } from '../../../components/layout/skeletons/shared';
import { Card, Skeleton } from '../../../components/ui';

/** Placeholder while a range loads: a large panel like the Overview's headline, then two more. */
export function StatsLoading({ label }: { label?: string }) {
  return (
    <LoadingStatus label={label}>
      <Card variant="panel" padding="lg" className="flex flex-col gap-4">
        <Skeleton className="h-12 w-64 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full rounded-md" />
        <Skeleton className="mt-4 h-44 w-full" />
      </Card>
      {[0, 1].map((i) => (
        <PanelSkeleton key={i}>
          <SectionHeaderSkeleton />
          <Skeleton className="h-32 w-full" />
        </PanelSkeleton>
      ))}
    </LoadingStatus>
  );
}
