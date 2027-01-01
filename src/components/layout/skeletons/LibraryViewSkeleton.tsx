import type React from 'react';
import { Card, Skeleton, SkeletonLoadingPill } from '../../ui';
import { CARD_TITLE_WIDTHS, TRACK_ROW_WIDTHS } from './constants';
import { Blocks, LoadingPillRow, LoadingStatus, PanelSkeleton, RowSkeleton, TrackTableSkeleton } from './shared';

const ALBUM_GRID_LAYOUT = {
  compact: 'grid grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3',
  medium: 'grid grid-cols-[repeat(auto-fill,minmax(--spacing(46),1fr))] gap-4',
  large: 'grid grid-cols-[repeat(auto-fill,minmax(--spacing(56),1fr))] gap-4.5',
} as const;

/** What the listener left open in the library. */
export interface LibraryShape {
  subView: 'tracks' | 'albums' | 'artists';
  albumViewMode: 'grid' | 'list';
  albumGridSize: keyof typeof ALBUM_GRID_LAYOUT;
  hasSelectedAlbumDetail: boolean;
}

function AlbumDetailSkeleton({ label }: { label?: string }) {
  return (
    <>
      <PanelSkeleton className="gap-4 rounded-3xl">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-28 rounded-lg" />
          {label && <SkeletonLoadingPill label={label} />}
        </div>
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
          <Skeleton className="size-36 shrink-0 rounded-2xl" />
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            <Blocks of={['h-7 w-64 max-w-full rounded-lg', 'h-4 w-44 rounded-md']} />
            <div className="flex flex-wrap gap-2">
              <Blocks of={['h-5 w-20 rounded-full', 'h-5 w-16 rounded-full']} />
            </div>
            <div className="mt-1 flex flex-wrap gap-2">
              <Blocks of={['h-9 w-28 rounded-lg', 'h-9 w-28 rounded-lg', 'h-9 w-24 rounded-lg']} />
            </div>
          </div>
        </div>
      </PanelSkeleton>
      <PanelSkeleton className="gap-2">
        {TRACK_ROW_WIDTHS.slice(0, 6).map((row, index) => (
          <RowSkeleton
            key={index}
            className="rounded-xl border border-line bg-card/50 px-3 py-2.5"
            lead={['h-4 w-6 rounded-md']}
            lines={[`h-3.5 rounded-md ${row.title}`, `h-3 rounded-md ${row.artist}`]}
            tail={['hidden h-5 w-12 rounded-md sm:block', 'h-4 w-11 rounded-md']}
          />
        ))}
      </PanelSkeleton>
    </>
  );
}

function AlbumListSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      {TRACK_ROW_WIDTHS.slice(0, 6).map((row, index) => (
        <RowSkeleton
          key={index}
          className="gap-3.5 rounded-xl border border-line bg-card/50 px-3.5 py-2.5"
          lead={['size-13 shrink-0 rounded-xl']}
          lines={[`h-4 rounded-md ${row.title}`, `h-3 rounded-md ${row.artist}`]}
          tail={['hidden h-5 w-16 rounded-full sm:block', 'h-4 w-14 rounded-md']}
        />
      ))}
    </div>
  );
}

function AlbumGridSkeleton({ size }: { size: LibraryShape['albumGridSize'] }) {
  return (
    <div className={ALBUM_GRID_LAYOUT[size]}>
      {Array.from({ length: 8 }, (_, i) => (
        <Card key={i} padding="none" className="flex flex-col overflow-hidden rounded-2xl">
          <Skeleton className="aspect-square w-full rounded-none" />
          <div className="flex flex-col gap-1.5 p-3">
            <Blocks of={[`h-4 rounded-md ${CARD_TITLE_WIDTHS[i % CARD_TITLE_WIDTHS.length]}`, 'h-3 w-24 rounded-md']} />
            <div className="mt-1 flex items-center justify-between">
              <Blocks of={['h-4.5 w-14 rounded-full', 'h-3 w-12 rounded-md']} />
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

function ArtistGridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(64),1fr))] gap-4">
      {CARD_TITLE_WIDTHS.map((width, index) => (
        <Card key={index} padding="sm" className="flex flex-col gap-3 rounded-2xl">
          <div className="flex items-center gap-3.5">
            <Skeleton className="size-16 shrink-0 rounded-2xl" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Blocks of={[`h-4.5 rounded-md ${width}`]} />
              <div className="flex gap-1.5">
                <Blocks of={['h-5 w-16 rounded-full', 'h-5 w-18 rounded-full']} />
              </div>
            </div>
          </div>
          <div className="mt-auto flex gap-2">
            <Blocks of={['h-8 flex-1 rounded-lg', 'h-8 w-20 rounded-lg']} />
          </div>
        </Card>
      ))}
    </div>
  );
}

/** The part of the library below its toolbar, also shown by `LibraryView` while that part loads. */
export const LibraryContentSkeleton: React.FC<LibraryShape & { label?: string }> = ({
  subView,
  albumViewMode,
  albumGridSize,
  hasSelectedAlbumDetail,
  label,
}) => {
  if (subView === 'albums' && hasSelectedAlbumDetail) {
    return (
      <LoadingStatus label={label}>
        <AlbumDetailSkeleton label={label} />
      </LoadingStatus>
    );
  }
  // The track table is part of the page's panel, so it brings no card of its own.
  if (subView === 'tracks') {
    return (
      <LoadingStatus label={label} className="gap-3">
        <LoadingPillRow label={label} />
        <TrackTableSkeleton />
      </LoadingStatus>
    );
  }
  return (
    <LoadingStatus label={label}>
      <PanelSkeleton>
        <LoadingPillRow label={label} />
        {subView === 'artists' && <ArtistGridSkeleton />}
        {subView === 'albums' &&
          (albumViewMode === 'list' ? <AlbumListSkeleton /> : <AlbumGridSkeleton size={albumGridSize} />)}
      </PanelSkeleton>
    </LoadingStatus>
  );
};

export function LibraryViewSkeleton({ label, ...shape }: LibraryShape & { label: string }) {
  const { subView } = shape;
  const content = <LibraryContentSkeleton {...shape} />;
  return (
    <LoadingStatus label={label}>
      <PanelSkeleton>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Skeleton tone="purple" className="size-10 rounded-xl" />
            <div className="flex flex-col gap-1.5">
              <Blocks of={['h-5 w-40 rounded-lg', 'h-3.5 w-52 max-w-[55vw] rounded-md']} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SkeletonLoadingPill label={label} />
            <Blocks of={['h-8.5 w-28 rounded-lg', 'h-8.5 w-28 rounded-lg']} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(['tracks', 'albums', 'artists'] as const).map((tab) => (
            <Skeleton key={tab} tone={subView === tab ? 'purple' : 'neutral'} className="h-8.5 w-22 rounded-lg" />
          ))}
          <Blocks of={['h-8.5 min-w-32 flex-1 rounded-lg', 'h-8.5 w-20 rounded-lg']} />
        </div>
        {subView === 'tracks' && (
          <>
            <div className="flex gap-2 overflow-hidden">
              <Blocks of={Array.from({ length: 7 }, () => 'h-7 w-24 shrink-0 rounded-lg')} />
            </div>
            {content}
          </>
        )}
      </PanelSkeleton>
      {subView !== 'tracks' && content}
    </LoadingStatus>
  );
}
