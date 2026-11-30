import React from 'react';
import { Card, Skeleton } from '../../../components/ui';

/** Placeholder for the data sections while a range loads: six tiles and two panels. */
export const StatsLoading = React.memo(function StatsLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" aria-label={label} className="flex flex-col gap-5">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(55),1fr))] gap-3.5">
        {(['purple', 'amber', 'cyan', 'pink', 'green', 'red'] as const).map((tone) => (
          <Card key={tone} padding="none" className="flex items-center gap-3.5 rounded-2xl px-5 py-4.5">
            <Skeleton tone={tone} className="size-11.5 shrink-0 rounded-xl" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3 w-24 rounded-md" />
              <Skeleton className="h-6 w-20 rounded-lg" />
            </div>
          </Card>
        ))}
      </div>
      {[0, 1].map((i) => (
        <Card key={i} variant="panel" padding="none" className="flex flex-col gap-3 px-5.5 py-5">
          <Skeleton className="h-5 w-40 rounded-md" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </Card>
      ))}
    </div>
  );
});
