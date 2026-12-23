import { cn } from '../../../utils/cn';
import { Card, Skeleton, SkeletonLoadingPill } from '../../ui';
import { CARD_TITLE_WIDTHS, TRACK_ROW_WIDTHS } from './constants';
import { ViewHeaderSkeleton } from './shared';

const EQ_BAR_HEIGHTS = [
  'h-20', 'h-14', 'h-24', 'h-16', 'h-12', 'h-18', 'h-22', 'h-15', 'h-20', 'h-14',
] as const;

export function SearchViewSkeleton({ loadingLabel }: { loadingLabel: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="flex flex-col gap-5 pb-6 motion-safe:animate-fade-in"
    >
      <ViewHeaderSkeleton loadingLabel={loadingLabel} />
      <Card variant="panel" padding="md" className="flex flex-col gap-3">
        <Skeleton className="h-10 w-full rounded-xl" />
        <div className="flex gap-2">
          {Array.from({ length: 5 }).map((_, idx) => (
            <Skeleton key={idx} shape="pill" className="h-7 w-20" />
          ))}
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: 10 }).map((_, idx) => (
          <Card key={idx} padding="sm" className="flex items-center gap-3 rounded-xl">
            <Skeleton className="size-11 shrink-0 rounded-lg" />
            <Skeleton className="h-4 w-24 rounded-md" />
          </Card>
        ))}
      </div>
    </div>
  );
}

/** Wide single-card skeleton reused for `StemProjectsLibraryView` Suspense and IPC fetch. */
export function StemProjectsCardSkeleton({ label }: { label?: string }) {
  return (
    <Card
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={label}
      variant="panel"
      padding="md"
      className="flex flex-col gap-4 px-6 py-8 motion-safe:animate-fade-in"
    >
      {label && (
        <div className="flex justify-end">
          <SkeletonLoadingPill label={label} />
        </div>
      )}
      <div className="flex flex-col items-center gap-3 text-center">
        <Skeleton className="size-12 rounded-2xl" />
        <Skeleton className="h-4.5 w-52 max-w-full rounded-md" />
        <Skeleton className="h-3 w-80 max-w-full rounded-md" />
        <div className="mt-1 grid w-full max-w-md grid-cols-4 gap-2 rounded-xl border border-line bg-black/25 p-2.5">
          <Skeleton shape="pill" className="h-2.5 w-full" />
          <Skeleton shape="pill" className="h-2.5 w-full" />
          <Skeleton shape="pill" className="h-2.5 w-full" />
          <Skeleton shape="pill" className="h-2.5 w-full" />
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
          <Skeleton className="h-3 w-20 rounded-md" />
          <Skeleton className="h-3 w-16 rounded-md" />
          <Skeleton className="h-8.5 w-36 rounded-lg" />
        </div>
      </div>
    </Card>
  );
}

export function StemProjectsViewSkeleton({ loadingLabel }: { loadingLabel: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="flex w-full flex-col gap-4 motion-safe:animate-fade-in"
    >
      <ViewHeaderSkeleton loadingLabel={loadingLabel} actions={<Skeleton className="h-9 w-40 rounded-lg" />} />
      <StemProjectsCardSkeleton />
    </div>
  );
}

export function DownloadsViewSkeleton({ loadingLabel }: { loadingLabel: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="flex w-full flex-col gap-4 motion-safe:animate-fade-in"
    >
      <ViewHeaderSkeleton loadingLabel={loadingLabel} actions={<Skeleton className="h-9 w-32 rounded-lg" />} />
      <Card variant="panel" padding="md" className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-9 min-w-48 flex-1 rounded-lg" />
          <Skeleton className="h-9 w-28 rounded-lg" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-8 w-28 rounded-lg" />
          <Skeleton className="h-8 w-36 rounded-lg" />
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
      </Card>
      <Card variant="panel" padding="md" className="flex flex-col gap-2.5">
        {TRACK_ROW_WIDTHS.slice(0, 4).map((row, idx) => (
          <div key={idx} className="flex items-center gap-3 rounded-xl bg-card px-3.5 py-2.5">
            <Skeleton className="size-9 shrink-0 rounded-lg" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className={cn('h-3.5 rounded-md', row.title)} />
              <Skeleton className="h-2 w-full max-w-sm rounded-full" />
            </div>
            <Skeleton className="h-7 w-16 rounded-lg" />
          </div>
        ))}
      </Card>
    </div>
  );
}

export function RadioViewSkeleton({ loadingLabel }: { loadingLabel: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="flex flex-col gap-5 pb-6 motion-safe:animate-fade-in"
    >
      <ViewHeaderSkeleton loadingLabel={loadingLabel} actions={<Skeleton className="h-9 w-36 rounded-lg" />} />
      <Card variant="panel" padding="md" className="flex flex-col gap-4">
        <div className="flex items-center gap-2.5">
          <Skeleton className="size-9 rounded-lg" />
          <Skeleton className="h-4.5 w-48 rounded-md" />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {CARD_TITLE_WIDTHS.map((width, idx) => (
            <Card key={idx} padding="md" className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <Skeleton className="size-15 shrink-0 rounded-xl" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className={cn('h-4.5 rounded-md', width)} />
                  <Skeleton shape="pill" className="h-5 w-20" />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-full rounded-md" />
                <Skeleton className="h-3.5 w-4/5 rounded-md" />
              </div>
              <div className="mt-1 flex items-center justify-between border-t border-line pt-3">
                <Skeleton className="h-3.5 w-20 rounded-md" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </div>
            </Card>
          ))}
        </div>
      </Card>
    </div>
  );
}

export function DspViewSkeleton({ loadingLabel }: { loadingLabel: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="flex flex-col gap-4 motion-safe:animate-fade-in"
    >
      <ViewHeaderSkeleton
        loadingLabel={loadingLabel}
        actions={
          <>
            <Skeleton shape="pill" className="h-7 w-24" />
            <Skeleton className="h-7 w-28 rounded-lg" />
          </>
        }
      />

      {/* Engine selector */}
      <Card variant="panel" padding="md" className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, idx) => (
          <Card key={idx} padding="sm" className="flex flex-col gap-2">
            <Skeleton className="h-4.5 w-32 rounded-md" />
            <Skeleton className="h-3 w-full rounded-md" />
            <Skeleton className="h-3 w-3/4 rounded-md" />
          </Card>
        ))}
      </Card>

      {/* 2x2 DSP parameter racks */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {Array.from({ length: 4 }, (_, idx) => (
          <Card key={idx} variant="panel" padding="md" className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Skeleton className="size-9 rounded-lg" />
                <Skeleton className="h-4.5 w-36 rounded-md" />
              </div>
              <Skeleton shape="pill" className="h-6 w-16" />
            </div>
            <Skeleton className="h-3 w-full rounded-full" />
            <div className="flex gap-2">
              <Skeleton className="h-7 w-14 rounded-lg" />
              <Skeleton className="h-7 w-14 rounded-lg" />
              <Skeleton className="h-7 w-14 rounded-lg" />
            </div>
          </Card>
        ))}
      </div>

      {/* Compact live FFT spectrum bar paired with 10-band graphic EQ */}
      <Card padding="sm" className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Skeleton className="size-7 rounded-lg" />
            <Skeleton className="h-4 w-44 rounded-md" />
          </div>
          <Skeleton className="h-3 w-48 max-w-[35vw] rounded-md" />
        </div>
        <Skeleton className="h-22 w-full rounded-xl" />
      </Card>

      {/* 10-band graphic EQ */}
      <Card variant="panel" padding="md" className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-44 rounded-lg" />
          <div className="flex gap-2">
            <Skeleton className="h-7 w-24 rounded-lg" />
            <Skeleton className="h-7 w-20 rounded-lg" />
          </div>
        </div>
        <div className="grid grid-cols-10 items-end gap-2 rounded-xl border border-line bg-black/25 p-4">
          {EQ_BAR_HEIGHTS.map((height, idx) => (
            <div key={idx} className="flex flex-col items-center gap-2">
              <Skeleton tone={idx % 2 === 0 ? 'purple' : 'cyan'} className={cn('w-3 rounded-full', height)} />
              <Skeleton className="h-3 w-8 rounded-sm" />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

export function StatsViewSkeleton({ loadingLabel }: { loadingLabel: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="flex flex-col gap-5 motion-safe:animate-fade-in"
    >
      <ViewHeaderSkeleton loadingLabel={loadingLabel} actions={<Skeleton className="h-8 w-24 rounded-lg" />} />

      {/* Range selector and persona chips */}
      <div className="flex flex-wrap items-center gap-3">
        <Skeleton className="h-8 w-96 max-w-full rounded-lg" />
        <Skeleton shape="pill" className="h-6 w-28" />
      </div>

      {/* 6 KPI tiles */}
      <div className="grid grid-cols-2 gap-3.5 md:grid-cols-3">
        {Array.from({ length: 6 }, (_, idx) => (
          <Card key={idx} padding="none" className="flex items-center gap-3.5 rounded-2xl px-5 py-4.5">
            <Skeleton className="size-11.5 shrink-0 rounded-xl" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3 w-24 rounded-md" />
              <Skeleton className="h-6 w-20 rounded-lg" />
            </div>
          </Card>
        ))}
      </div>

      {/* Top charts: tabs and ranked rows */}
      <Card variant="panel" padding="none" className="px-5.5 py-5">
        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-9 rounded-lg" />
            <Skeleton className="h-4.5 w-32 rounded-md" />
          </div>
          <Skeleton className="h-7 w-56 rounded-lg" />
        </div>
        <div className="flex flex-col gap-2">
          {TRACK_ROW_WIDTHS.slice(0, 5).map((row, idx) => (
            <div key={idx} className="flex items-center gap-3">
              <Skeleton className="h-4 w-5 rounded-sm" />
              <Skeleton className="size-9 shrink-0 rounded-md" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className={cn('h-3.5 rounded-md', row.title)} />
                <Skeleton className="h-1.5 w-full rounded-full" />
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Charts panel */}
      <Card variant="panel" padding="none" className="px-5.5 py-5">
        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-9 rounded-lg" />
            <Skeleton className="h-4.5 w-36 rounded-md" />
          </div>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(70),1fr))] gap-5">
          <Skeleton shape="circle" className="mx-auto size-56" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      </Card>
    </div>
  );
}
