import type React from 'react';
import type { PopoverAnchor } from '../../../../components/ui/Popover';
import { ListPlus, MoreVertical, X } from '../../../../components/ui/icons';
import type { ProviderTrackMeta } from '../../../../types/integrations';
import type { QueueItem } from '../../../../types/queue';
import { cn } from '../../../../utils/cn';
import { stripFileScheme } from '../../../../utils/exportPaths';
import { isProviderUri, isRemoteUri } from '../../../../utils/providerUri';
import {
  EMPTY_CELL,
  numberCell,
  pathCell,
  READ_ONLY_CELLS,
  textCell,
  type CellEnv,
  type CellRenderer,
  type TrackCellRow,
} from '../../../library/sections/libraryColumnCells';
import type { LibraryColumnId } from '../../../library/sections/libraryColumnsModel';
import { formatQualityDetail, isHiRes } from '../../../library/sections/trackModel';
import { ROW_ACTION_DIM, TrackAction, TrackQualityCell, TrackTitleCell } from '../../../library/sections/trackRowParts';
import type { QueueTrackLookup, QueueTrackMeta } from '../../queueTrackMeta';
import { formatTime } from '../../../../utils/timeFormat';

/** Hi-res hint for items without a library track, read from the format label. */
const HI_RES_LABEL = /FLAC|WAV|ALAC|96kHz|192kHz|88\.2kHz/i;
/** The sample rate inside a provider quality label, e.g. " 44.1kHz". */
const LABEL_SAMPLE_RATE = / \d+(?:\.\d+)?kHz/;

/** A song of the queue and its places: in the queue, and in the list as shown (both 0-based). */
export interface QueuePlace {
  item: QueueItem;
  originalIdx: number;
  displayIdx: number;
}

/** Row handlers, stable so memoised rows do not re-render. */
interface QueueRowActions {
  click: (place: QueuePlace, e: React.MouseEvent) => void;
  toggleSelected: (place: QueuePlace, range: boolean) => void;
  startDrag: (place: QueuePlace, e: React.PointerEvent) => void;
  playNext: (originalIdx: number) => void;
  remove: (id: string, e: React.MouseEvent) => void;
  openFolder: (uri: string, e: React.MouseEvent) => void;
  /** `toggles`: closes the menu when it is open for this row. */
  openMenu: (place: QueuePlace, anchorRect: PopoverAnchor, toggles: boolean) => void;
}

/** Everything a queue row needs that is the same for every row. */
export interface QueueCellEnv extends CellEnv {
  actions: QueueRowActions;
  lookup: QueueTrackLookup;
  providerMetaByUri: Record<string, ProviderTrackMeta>;
}

/** Per-row values a queue cell reads. */
export interface QueueCellRow extends QueuePlace, Omit<TrackCellRow, 'track' | 'index' | 'album'> {
  meta: QueueTrackMeta;
  /** Place in the play order (1-based). */
  trackNumber: number;
  isSelected: boolean;
}

/** The buttons sit close together in a low row, so they do not lift on hover. */
const FLAT = 'hover:translate-none hover:shadow-none';

/** Cells that read the queue item itself. The other columns come from the library. */
const QUEUE_CELLS: Partial<Record<LibraryColumnId, CellRenderer<QueueCellRow, QueueCellEnv>>> = {
  index: ({ trackNumber, isCurrent }) => numberCell(trackNumber, isCurrent, 'text-fg-muted'),
  title: ({ item, meta, isCurrent, compact, showCovers, artistShown, albumShown }, { loc }) => (
    <TrackTitleCell
      title={item.title}
      subline={[artistShown ? null : item.artist || loc.player.unknownArtist, albumShown ? null : meta.albumTitle]}
      coverSrc={meta.cover}
      showCover={showCovers}
      compact={compact}
      isCurrent={isCurrent}
      favorite={meta.track?.is_favorite}
    />
  ),
  artist: ({ item }, { loc }) => textCell(item.artist || loc.player.unknownArtist),
  album: ({ meta }) => textCell(meta.albumTitle),
  quality: ({ item, meta, compact }) => {
    const isProvider = isProviderUri(item.uri);
    // A wrapped provider label takes two lines, which leaves no room for a third in a compact row.
    const detail = isProvider && compact ? '' : formatQualityDetail(meta.sampleRate ?? 0, meta.bitDepth);
    return (
      <TrackQualityCell
        track={meta.track}
        // A provider label carries the sample rate too ("YT - OPUS 145kbps 48kHz"): say it once.
        format={isProvider && detail ? meta.format.replace(LABEL_SAMPLE_RATE, '') : meta.format}
        hiRes={meta.track ? isHiRes(meta.track) : HI_RES_LABEL.test(meta.format)}
        detail={detail}
        longLabel={isProvider}
        compact={compact}
      />
    );
  },
  duration: ({ item, isCurrent }) => numberCell(formatTime(item.duration_ms), isCurrent, 'text-fg-secondary'),
  path: ({ item: { uri } }, { loc, actions }) => {
    const path = stripFileScheme(uri);
    if (isRemoteUri(uri)) return textCell(path, 'min-w-0 truncate font-mono text-xs text-fg-muted');
    return pathCell(path, `${path} • ${loc.queue.openContainingFolder}`, (e) => actions.openFolder(uri, e));
  },
  actions: (row, { loc, actions }) => (
    // Dimmed until the row is hovered or focused, unless the row is playing or selected.
    <div className={cn('flex items-center justify-center gap-0.5', !row.isCurrent && !row.isSelected && ROW_ACTION_DIM)}>
      <TrackAction tone="neutral" className={FLAT} label={loc.queue.playNext} onClick={() => actions.playNext(row.originalIdx)}>
        <ListPlus />
      </TrackAction>
      <TrackAction
        tone="neutral"
        className={cn(FLAT, 'hover:text-accent-red')}
        label={loc.queue.remove}
        onClick={(e) => actions.remove(row.item.id, e)}
      >
        <X />
      </TrackAction>
      <TrackAction
        tone="neutral"
        className={FLAT}
        label={loc.queue.moreActions}
        aria-haspopup="menu"
        data-queue-menu-trigger={row.item.id}
        onClick={(e) => actions.openMenu(row, e.currentTarget.getBoundingClientRect(), true)}
      >
        <MoreVertical />
      </TrackAction>
    </div>
  ),
};

const LIBRARY_CELLS: Partial<Record<LibraryColumnId, CellRenderer<TrackCellRow, CellEnv>>> = READ_ONLY_CELLS;

/** Content of one queue cell. The caller wraps it in the cell box (padding, alignment). */
export function renderQueueCell(id: LibraryColumnId, row: QueueCellRow, env: QueueCellEnv): React.ReactNode {
  const queueCell = QUEUE_CELLS[id];
  if (queueCell) return queueCell(row, env);
  const { track, album } = row.meta;
  // A stream or a file outside the library has nothing to show here.
  if (!track) return EMPTY_CELL;
  return LIBRARY_CELLS[id]?.({ ...row, track, album: album ?? undefined, index: row.originalIdx }, env);
}
