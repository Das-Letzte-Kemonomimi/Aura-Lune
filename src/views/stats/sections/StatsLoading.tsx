import React from 'react';
import { Card, Skeleton } from '../../../components/ui';

/** Placeholder while a range loads: a large panel like the Overview's headline, then two more. */
export const StatsLoading = React.memo(function StatsLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" aria-label={label} className="flex flex-col gap-5">
      <Card variant="panel" padding="lg" className="flex flex-col gap-4">
        <Skeleton className="h-12 w-64 max-w-full rounded-xl" />
        <Skeleton className="h-4 w-96 max-w-full rounded-md" />
        <Skeleton className="mt-4 h-44 w-full rounded-xl" />
      </Card>
      {[0, 1].map((i) => (
        <Card key={i} variant="panel" padding="lg" className="flex flex-col gap-3">
          <Skeleton className="h-5 w-40 rounded-md" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </Card>
      ))}
    </div>
  );
});
