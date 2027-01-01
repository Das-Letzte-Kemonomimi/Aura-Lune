import { cn } from '../../../utils/cn';
import { Card, Skeleton } from '../../ui';
import { CARD_TITLE_WIDTHS, TRACK_ROW_WIDTHS } from './constants';
import { Blocks, LoadingPillRow, LoadingStatus, PanelSkeleton, RowSkeleton, ViewSkeleton } from './shared';

const EQ_BAR_HEIGHTS = [
  'h-20', 'h-14', 'h-24', 'h-16', 'h-12', 'h-18', 'h-22', 'h-15', 'h-20', 'h-14',
] as const;

const PILL_BAR = 'h-2.5 w-full rounded-full';

export function SearchViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton label={label} className="gap-5 pb-6">
      <PanelSkeleton>
        <Skeleton className="h-10 w-full rounded-xl" />
        <div className="flex gap-2">
          <Blocks of={Array.from({ length: 5 }, () => 'h-7 w-20 rounded-full')} />
        </div>
      </PanelSkeleton>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: 10 }, (_, i) => (
          <Card key={i} padding="sm" className="flex items-center gap-3 rounded-xl">
            <Blocks of={['size-11 shrink-0 rounded-lg', 'h-4 w-24 rounded-md']} />
          </Card>
        ))}
      </div>
    </ViewSkeleton>
  );
}

/** One wide card, also shown by `StemProjectsLibraryView` while it loads the projects. */
export function StemProjectsCardSkeleton({ label }: { label?: string }) {
  return (
    <LoadingStatus label={label}>
      <PanelSkeleton className="gap-4 px-6 py-8">
        <LoadingPillRow label={label} />
        <div className="flex flex-col items-center justify-center gap-3 py-4 text-center">
          <Blocks of={['size-12 rounded-2xl', 'h-4.5 w-52 max-w-full rounded-md', 'h-3 w-80 max-w-full rounded-md']} />
          <div className="mt-1 grid w-full max-w-md grid-cols-4 gap-2 rounded-xl border border-line bg-black/25 p-2.5">
            <Blocks of={[PILL_BAR, PILL_BAR, PILL_BAR, PILL_BAR]} />
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            <Blocks of={['h-3 w-20 rounded-md', 'h-3 w-16 rounded-md', 'h-8.5 w-36 rounded-lg']} />
          </div>
        </div>
      </PanelSkeleton>
    </LoadingStatus>
  );
}

export function StemProjectsViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton label={label} actions={['h-9 w-40 rounded-lg']}>
      <StemProjectsCardSkeleton />
    </ViewSkeleton>
  );
}

export function DownloadsViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton label={label} actions={['h-9 w-32 rounded-lg']}>
      <PanelSkeleton>
        <div className="flex flex-wrap gap-2">
          <Blocks of={['h-9 min-w-48 flex-1 rounded-lg', 'h-9 w-28 rounded-lg']} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Blocks of={['h-8 w-28 rounded-lg', 'h-8 w-36 rounded-lg', 'h-8 w-24 rounded-lg']} />
        </div>
      </PanelSkeleton>
      <PanelSkeleton className="gap-2.5">
        {TRACK_ROW_WIDTHS.slice(0, 4).map((row, index) => (
          <RowSkeleton
            key={index}
            className="rounded-xl bg-card px-3.5 py-2.5"
            lead={['size-9 shrink-0 rounded-lg']}
            lines={[`h-3.5 rounded-md ${row.title}`, 'h-2 w-full max-w-sm rounded-full']}
            tail={['h-7 w-16 rounded-lg']}
          />
        ))}
      </PanelSkeleton>
    </ViewSkeleton>
  );
}

export function RadioViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton label={label} actions={['h-9 w-36 rounded-lg']} className="gap-5 pb-6">
      <PanelSkeleton className="gap-4">
        <div className="flex items-center gap-2.5">
          <Blocks of={['size-9 rounded-lg', 'h-4.5 w-48 rounded-md']} />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {CARD_TITLE_WIDTHS.map((width, index) => (
            <Card key={index} padding="md" className="flex flex-col gap-3">
              <RowSkeleton
                className="items-start"
                lead={['size-15 shrink-0 rounded-xl']}
                lines={[`h-4.5 rounded-md ${width}`, 'h-5 w-20 rounded-full']}
              />
              <div className="flex flex-col gap-1.5">
                <Blocks of={['h-3.5 w-full rounded-md', 'h-3.5 w-4/5 rounded-md']} />
              </div>
              <div className="mt-1 flex items-center justify-between border-t border-line pt-3">
                <Blocks of={['h-3.5 w-20 rounded-md', 'h-8 w-20 rounded-lg']} />
              </div>
            </Card>
          ))}
        </div>
      </PanelSkeleton>
    </ViewSkeleton>
  );
}

export function DspViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton label={label} actions={['h-7 w-24 rounded-full', 'h-7 w-28 rounded-lg']}>
      {/* Engine selector */}
      <PanelSkeleton className="grid grid-cols-1 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Card key={i} padding="sm" className="flex flex-col gap-2">
            <Blocks of={['h-4.5 w-32 rounded-md', 'h-3 w-full rounded-md', 'h-3 w-3/4 rounded-md']} />
          </Card>
        ))}
      </PanelSkeleton>

      {/* 2x2 DSP parameter racks */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <PanelSkeleton key={i}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Blocks of={['size-9 rounded-lg', 'h-4.5 w-36 rounded-md']} />
              </div>
              <Skeleton shape="pill" className="h-6 w-16" />
            </div>
            <Skeleton className="h-3 w-full rounded-full" />
            <div className="flex gap-2">
              <Blocks of={['h-7 w-14 rounded-lg', 'h-7 w-14 rounded-lg', 'h-7 w-14 rounded-lg']} />
            </div>
          </PanelSkeleton>
        ))}
      </div>

      {/* Live spectrum */}
      <Card padding="sm" className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Blocks of={['size-7 rounded-lg', 'h-4 w-44 rounded-md']} />
          </div>
          <Skeleton className="h-3 w-48 max-w-[35vw] rounded-md" />
        </div>
        <Skeleton className="h-22 w-full rounded-xl" />
      </Card>

      {/* 10-band graphic EQ */}
      <PanelSkeleton className="gap-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-44 rounded-lg" />
          <div className="flex gap-2">
            <Blocks of={['h-7 w-24 rounded-lg', 'h-7 w-20 rounded-lg']} />
          </div>
        </div>
        <div className="grid grid-cols-10 items-end gap-2 rounded-xl border border-line bg-black/25 p-4">
          {EQ_BAR_HEIGHTS.map((height, index) => (
            <div key={index} className="flex flex-col items-center gap-2">
              <Skeleton tone={index % 2 === 0 ? 'purple' : 'cyan'} className={cn('w-3 rounded-full', height)} />
              <Skeleton className="h-3 w-8 rounded-sm" />
            </div>
          ))}
        </div>
      </PanelSkeleton>
    </ViewSkeleton>
  );
}

export function StatsViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton label={label} actions={['h-8 w-24 rounded-lg']} className="gap-5">
      {/* Range selector and persona chips */}
      <div className="flex flex-wrap items-center gap-3">
        <Blocks of={['h-8 w-96 max-w-full rounded-lg', 'h-6 w-28 rounded-full']} />
      </div>

      {/* 6 KPI tiles */}
      <div className="grid grid-cols-2 gap-3.5 md:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Card key={i} padding="none" className="rounded-2xl px-5 py-4.5">
            <RowSkeleton
              className="gap-3.5"
              lead={['size-11.5 shrink-0 rounded-xl']}
              lines={['h-3 w-24 rounded-md', 'h-6 w-20 rounded-lg']}
            />
          </Card>
        ))}
      </div>

      {/* Top charts: tabs and ranked rows */}
      <PanelSkeleton className="gap-2 px-5.5 py-5">
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Blocks of={['size-9 rounded-lg', 'h-4.5 w-32 rounded-md']} />
          </div>
          <Skeleton className="h-7 w-56 rounded-lg" />
        </div>
        {TRACK_ROW_WIDTHS.slice(0, 5).map((row, index) => (
          <RowSkeleton
            key={index}
            lead={['h-4 w-5 rounded-sm', 'size-9 shrink-0 rounded-md']}
            lines={[`h-3.5 rounded-md ${row.title}`, 'h-1.5 w-full rounded-full']}
          />
        ))}
      </PanelSkeleton>

      {/* Charts panel */}
      <PanelSkeleton className="gap-3.5 px-5.5 py-5">
        <div className="flex items-center gap-2.5">
          <Blocks of={['size-9 rounded-lg', 'h-4.5 w-36 rounded-md']} />
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(70),1fr))] gap-5">
          <Skeleton shape="circle" className="mx-auto size-56" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      </PanelSkeleton>
    </ViewSkeleton>
  );
}
