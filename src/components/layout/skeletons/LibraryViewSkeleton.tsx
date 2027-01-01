import { Card, Skeleton } from '../../ui';
import { CARD_TITLE_WIDTHS, TRACK_ROW_WIDTHS } from './constants';
import { Blocks, LoadingStatus, PanelSkeleton, RowSkeleton, TrackTableSkeleton, ViewSkeleton } from './shared';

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

function AlbumDetailSkeleton() {
  return (
    <>
      <PanelSkeleton className="@container">
        <Skeleton className="h-7 w-28 rounded-lg" />
        <div className="flex flex-col items-start gap-5 @lg:flex-row @lg:items-center">
          <Skeleton className="size-28 shrink-0 rounded-xl @lg:size-36" />
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            <Blocks of={['h-8 w-64 max-w-full rounded-lg', 'h-4 w-44 rounded-md', 'h-3.5 w-72 max-w-full rounded-md']} />
            <div className="mt-1 flex flex-wrap gap-2">
              <Blocks of={['h-9 w-28 rounded-lg', 'h-9 w-28 rounded-lg', 'h-9 w-28 rounded-lg', 'size-9 rounded-lg']} />
            </div>
          </div>
        </div>
      </PanelSkeleton>
      <PanelSkeleton className="gap-2">
        {TRACK_ROW_WIDTHS.slice(0, 6).map((row, index) => (
          <RowSkeleton
            key={index}
            className="h-14 px-3"
            lead={['h-4 w-6 rounded-md']}
            lines={[`h-3.5 rounded-md ${row.title}`]}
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
        <Card key={index} padding="none" className="px-4 py-2.5">
          <RowSkeleton
            className="gap-4"
            lead={['size-13 shrink-0 rounded-lg']}
            lines={[`h-4 rounded-md ${row.title}`, `h-3 rounded-md ${row.artist}`]}
            tail={['hidden h-3.5 w-28 rounded-md sm:block', 'h-7 w-32 rounded-lg']}
          />
        </Card>
      ))}
    </div>
  );
}

function AlbumGridSkeleton({ size }: { size: LibraryShape['albumGridSize'] }) {
  return (
    <div className={ALBUM_GRID_LAYOUT[size]}>
      {Array.from({ length: 12 }, (_, i) => (
        <Card key={i} padding="none" className={size === 'compact' ? 'flex flex-col gap-2 p-2.5' : 'flex flex-col gap-2.5 p-3'}>
          <Blocks
            of={[
              'aspect-square w-full rounded-lg',
              `h-4 rounded-md ${CARD_TITLE_WIDTHS[i % CARD_TITLE_WIDTHS.length]}`,
              'h-3 w-24 rounded-md',
            ]}
          />
        </Card>
      ))}
    </div>
  );
}

function ArtistGridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(64),1fr))] gap-4">
      {CARD_TITLE_WIDTHS.map((width, index) => (
        <Card key={index} padding="sm" className="flex flex-col gap-3">
          <RowSkeleton
            className="gap-3.5"
            lead={['size-16 shrink-0 rounded-full']}
            lines={[`h-4.5 rounded-md ${width}`, 'h-3 w-32 rounded-md']}
          />
          <div className="flex gap-2">
            <Blocks of={['h-7 flex-1 rounded-lg', 'size-7 rounded-lg']} />
          </div>
        </Card>
      ))}
    </div>
  );
}

/** The part of the library below its toolbar, also shown by `LibraryView` while that part loads. */
export function LibraryContentSkeleton({ subView, albumViewMode, albumGridSize, hasSelectedAlbumDetail, label }: LibraryShape & { label?: string }) {
  const content = () => {
    // The track table is part of the page's panel, so it brings no panel of its own.
    if (subView === 'tracks') return <TrackTableSkeleton />;
    if (subView === 'albums' && hasSelectedAlbumDetail) return <AlbumDetailSkeleton />;
    return (
      <PanelSkeleton>
        {subView === 'artists' ? (
          <ArtistGridSkeleton />
        ) : albumViewMode === 'list' ? (
          <AlbumListSkeleton />
        ) : (
          <AlbumGridSkeleton size={albumGridSize} />
        )}
      </PanelSkeleton>
    );
  };
  return <LoadingStatus label={label}>{content()}</LoadingStatus>;
}

export function LibraryViewSkeleton({ label, ...shape }: LibraryShape & { label: string }) {
  const isTracks = shape.subView === 'tracks';
  const content = <LibraryContentSkeleton {...shape} />;
  return (
    <ViewSkeleton
      label={label}
      actions={['hidden h-9 w-32 rounded-lg sm:block', 'hidden h-9 w-32 rounded-lg sm:block', 'size-9 rounded-lg']}
      toolbar={
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Blocks of={['h-9 w-72 max-w-full rounded-xl', 'h-9 min-w-32 flex-1 rounded-lg', 'h-9 w-24 rounded-lg', 'h-9 w-24 rounded-lg']} />
          </div>
          {isTracks && (
            <>
              <div className="flex gap-1.5 overflow-hidden">
                <Blocks of={Array.from({ length: 7 }, () => 'h-7 w-24 shrink-0 rounded-lg')} />
              </div>
              {content}
            </>
          )}
        </>
      }
    >
      {!isTracks && content}
    </ViewSkeleton>
  );
}
