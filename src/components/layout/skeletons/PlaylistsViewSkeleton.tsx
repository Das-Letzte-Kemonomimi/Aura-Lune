import { Card, Skeleton } from '../../ui';
import { CARD_TITLE_WIDTHS } from './constants';
import { Blocks, LoadingStatus, PanelSkeleton, RowSkeleton, TrackTableSkeleton, ViewSkeleton } from './shared';

/** The tracks of a playlist, also shown by `PlaylistsView` while they load. */
export function PlaylistTracksSkeleton({ label }: { label?: string }) {
  return (
    <LoadingStatus label={label}>
      <TrackTableSkeleton rows={6} />
    </LoadingStatus>
  );
}

/** Large covers while no playlist is open. */
const GallerySkeleton = () => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(48),1fr))] gap-4 p-0.5">
    {CARD_TITLE_WIDTHS.map((width, index) => (
      <Card key={index} padding="none" className="flex flex-col gap-3 p-3">
        <Skeleton className="aspect-square w-full rounded-lg" />
        <RowSkeleton lines={[`h-4 rounded-md ${width}`, 'h-3 w-24 rounded-md']} />
      </Card>
    ))}
  </div>
);

/** One row of small covers above the open playlist. */
const ShelfSkeleton = () => (
  <div className="flex gap-2 overflow-hidden p-0.5">
    {CARD_TITLE_WIDTHS.map((width, index) => (
      <RowSkeleton
        key={index}
        className="w-58 shrink-0 gap-5 rounded-xl border border-line p-2 short:p-1.5"
        lead={['size-12 shrink-0 rounded-lg short:size-8.5']}
        lines={[`h-3.5 rounded-md ${width}`, 'h-3 w-20 rounded-md']}
      />
    ))}
  </div>
);

export function PlaylistsViewSkeleton({ label, hasSelectedPlaylist }: { label: string; hasSelectedPlaylist: boolean }) {
  return (
    <ViewSkeleton
      label={label}
      actions={['h-9 w-20 rounded-lg']}
      toolbar={
        <>
          <div className="flex gap-2">
            <Blocks of={['h-9 flex-1 rounded-lg', hasSelectedPlaylist ? 'h-9 w-24 rounded-lg' : 'h-9 w-44 rounded-lg']} />
          </div>
          {hasSelectedPlaylist ? <ShelfSkeleton /> : <GallerySkeleton />}
        </>
      }
    >
      {hasSelectedPlaylist && (
        <>
          <PanelSkeleton>
            <div className="flex items-center gap-4">
              <Skeleton className="size-28 shrink-0 rounded-xl short:size-14" />
              <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                <Blocks of={['h-7 w-64 max-w-full rounded-lg', 'h-3.5 w-80 max-w-full rounded-md']} />
                <div className="flex flex-wrap gap-2">
                  <Blocks of={['h-9 w-20 rounded-lg', 'h-9 w-24 rounded-lg', 'h-9 w-28 rounded-lg', 'size-9 rounded-lg']} />
                </div>
              </div>
            </div>
          </PanelSkeleton>
          <PanelSkeleton className="gap-3">
            <Skeleton className="h-9 w-full rounded-lg" />
            <PlaylistTracksSkeleton />
          </PanelSkeleton>
        </>
      )}
    </ViewSkeleton>
  );
}
