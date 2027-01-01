import { StatsLoading } from '../../../views/stats/sections/StatsLoading';
import { Card, Skeleton } from '../../ui';
import { CARD_TITLE_WIDTHS, TRACK_ROW_WIDTHS } from './constants';
import { Blocks, LoadingStatus, PanelSkeleton, RowSkeleton, SectionHeaderSkeleton, ViewSkeleton } from './shared';

const times = <T,>(count: number, value: T): T[] => Array.from({ length: count }, () => value);

export function SearchViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton
      label={label}
      actions={['size-9 rounded-lg', 'size-9 rounded-lg']}
      toolbar={<Blocks of={['h-12 w-full rounded-xl', 'h-9 w-64 max-w-full rounded-xl']} />}
    >
      <PanelSkeleton>
        <SectionHeaderSkeleton />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3.5">
          {Array.from({ length: 12 }, (_, i) => (
            <Card key={i} padding="none" className="flex flex-col gap-2.5 p-2.5">
              <Blocks of={['aspect-square w-full rounded-lg', 'h-4 w-24 rounded-md']} />
            </Card>
          ))}
        </div>
      </PanelSkeleton>
    </ViewSkeleton>
  );
}

/** The project cards, also shown by `StemProjectsLibraryView` while it loads the projects. */
export function StemProjectsCardSkeleton({ label }: { label?: string }) {
  return (
    <LoadingStatus label={label} className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(66),1fr))] gap-4">
      {CARD_TITLE_WIDTHS.map((width, index) => (
        <Card key={index} padding="sm" className="flex flex-col gap-3">
          <RowSkeleton lines={[`h-4.5 rounded-md ${width}`, 'h-3.5 w-40 rounded-md']} />
          <RowSkeleton
            className="border-t border-line pt-2"
            lines={['h-3.5 w-28 rounded-md']}
            tail={['size-7 rounded-lg', 'size-7 rounded-lg']}
          />
        </Card>
      ))}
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
          <Blocks of={['h-9 min-w-48 flex-1 rounded-lg', 'h-9 w-24 rounded-lg', 'h-9 w-24 rounded-lg']} />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          <Blocks of={times(7, 'h-13')} />
        </div>
        <Skeleton className="h-9 w-32 self-end rounded-lg" />
      </PanelSkeleton>
      <PanelSkeleton>
        <SectionHeaderSkeleton />
        {TRACK_ROW_WIDTHS.slice(0, 3).map((row, index) => (
          <Card key={index} padding="sm">
            <RowSkeleton lines={[`h-3.5 rounded-md ${row.title}`, 'h-1.5 w-full rounded-full']} tail={['h-7 w-16 rounded-lg']} />
          </Card>
        ))}
      </PanelSkeleton>
    </ViewSkeleton>
  );
}

export function RadioViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton label={label} actions={['h-9 w-36 rounded-lg']}>
      <PanelSkeleton>
        <SectionHeaderSkeleton />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {CARD_TITLE_WIDTHS.map((width, index) => (
            <Card key={index} padding="sm" className="flex flex-col gap-3">
              <RowSkeleton
                className="gap-3.5"
                lead={['size-15 shrink-0 rounded-lg']}
                lines={[`h-4.5 rounded-md ${width}`, 'h-3 w-28 rounded-md']}
              />
              <Blocks of={['h-3.5 w-full rounded-md', 'h-3.5 w-4/5 rounded-md']} />
              <RowSkeleton className="border-t border-line pt-2.5" lines={['h-3.5 w-20 rounded-md']} tail={['h-9 w-20 rounded-lg']} />
            </Card>
          ))}
        </div>
      </PanelSkeleton>
    </ViewSkeleton>
  );
}

export function DspViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton
      label={label}
      actions={['hidden h-9 w-44 rounded-lg sm:block', 'h-9 w-24 rounded-lg']}
      toolbar={
        <div className="flex gap-1.5 overflow-hidden border-t border-line/60 pt-3">
          <Blocks of={times(5, 'h-7 w-24 shrink-0 rounded-lg')} />
        </div>
      }
    >
      {/* Engine */}
      <PanelSkeleton>
        <SectionHeaderSkeleton />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(55),1fr))] gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Card key={i} padding="sm">
              <RowSkeleton lines={['h-4.5 w-32 rounded-md', 'h-3 w-full rounded-md', 'h-3 w-3/4 rounded-md']} />
            </Card>
          ))}
        </div>
        <Skeleton className="h-12" />
      </PanelSkeleton>

      {/* Tempo, pitch and speed */}
      <PanelSkeleton>
        <SectionHeaderSkeleton />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Card key={i} className="flex flex-col gap-5">
              <Blocks of={['h-4.5 w-36 rounded-md', 'h-7 w-32 rounded-lg', 'h-1.5 w-full rounded-full', 'h-9 w-full rounded-lg']} />
            </Card>
          ))}
        </div>
      </PanelSkeleton>

      {/* Presets and sound profiles */}
      <PanelSkeleton>
        <SectionHeaderSkeleton />
        <div className="flex gap-2.5">
          <Blocks of={['h-9 flex-1 rounded-lg', 'h-9 w-32 rounded-lg']} />
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(55),1fr))] gap-2">
          <Blocks of={times(5, 'h-15')} />
        </div>
      </PanelSkeleton>

      {/* Spectrum above the preamp and the equalizer */}
      <div className="flex flex-col gap-4">
        <Card variant="panel" padding="sm" className="flex flex-col gap-2.5">
          <SectionHeaderSkeleton />
          <Skeleton className="h-22 w-full" />
        </Card>
        <div className="flex flex-col gap-4 md:flex-row">
          <PanelSkeleton className="md:w-56 md:shrink-0">
            <SectionHeaderSkeleton />
            <Skeleton className="h-72 w-full" />
          </PanelSkeleton>
          <PanelSkeleton className="min-w-0 flex-1">
            <SectionHeaderSkeleton actions={['h-5 w-9 rounded-full']} />
            <div className="flex flex-wrap gap-2">
              <Blocks of={['h-9 w-44 rounded-lg', 'h-9 w-24 rounded-lg', 'h-9 w-24 rounded-lg']} />
            </div>
            <Skeleton className="h-60 w-full" />
          </PanelSkeleton>
        </div>
      </div>
    </ViewSkeleton>
  );
}

/** The heading with its tabs, then the same outline the view shows while it reads the numbers. */
export function StatsViewSkeleton({ label }: { label: string }) {
  return (
    <ViewSkeleton
      label={label}
      actions={['h-9 w-24 rounded-lg']}
      toolbar={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Blocks of={['h-9 w-80 max-w-full rounded-xl', 'h-9 w-96 max-w-full rounded-xl']} />
        </div>
      }
    >
      <StatsLoading />
    </ViewSkeleton>
  );
}
