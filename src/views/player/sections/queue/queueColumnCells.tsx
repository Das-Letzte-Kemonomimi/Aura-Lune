import React from 'react';
import { ListPlus, MoreVertical, X } from '../../../../components/ui/icons';
import { IconButton } from '../../../../components/ui';
import type { Translations } from '../../../../i18n';
import type { AlbumRecord, TrackRecord } from '../../../../types/library';
import { stripFileScheme } from '../../../../utils/exportPaths';
import { cn } from '../../../../utils/cn';
import { isProviderUri } from '../../../../utils/providerUri';
import { isStreamUri } from '../../../../utils/radioStation';
import {
  EMPTY_CELL,
  renderLibraryCell,
  textCell,
  type LibraryCellEnv,
  type LibraryCellRow,
  type LibraryRowActions,
} from '../../../library/sections/libraryColumnCells';
import type { LibraryColumnId } from '../../../library/sections/libraryColumnsModel';
import { TrackQualityCell, TrackTitleCell } from '../../../library/sections/trackRowParts';
import { formatReplayGain, formatSampleRate, isHiRes } from '../../../library/sections/trackModel';

/** Hi-res hint for items without a library track, read from the format label. */
const HI_RES_LABEL = /FLAC|WAV|ALAC|96kHz|192kHz|88\.2kHz/i;
/** The sample rate inside a provider quality label, e.g. " 44.1kHz". */
const LABEL_SAMPLE_RATE = / \d+(?:\.\d+)?kHz/;

export interface QueueRowActions {
  playNext: (originalIdx: number, e: React.MouseEvent) => void;
  remove: (id: string, e: React.MouseEvent) => void;
  openFolder: (uri: string, e: React.MouseEvent) => void;
  openMenu: (
    originalIdx: number,
    id: string,
    anchorRect: { top: number; bottom: number; left: number; right: number },
    e: React.MouseEvent,
  ) => void;
}

/** Everything a queue cell needs that is the same for every row. Built once per table render. */
export interface QueueCellEnv {
  loc: Translations;
  actions: QueueRowActions;
  /** Inputs of the read-only library cells (Genre, Year, BPM, …) shown for items with a library track. */
  library: LibraryCellEnv;
}

/** Per-row values a queue cell reads. */
export interface QueueCellRow {
  id: string;
  originalIdx: number;
  displayIdx: number;
  /** Position shown in the Index column (1-based). */
  trackNumber: number;
  title: string;
  artist: string;
  album: string | null;
  uri: string;
  cover: string | null;
  format: string;
  sampleRate: number | undefined;
  bitDepth: number | null | undefined;
  formattedDuration: string;
  /** Library track behind the item; `undefined` for streams, provider items and unscanned files. */
  track: TrackRecord | undefined;
  albumRecord: AlbumRecord | null | undefined;
  isCurrent: boolean;
  isSelected: boolean;
  compact: boolean;
  showCovers: boolean;
  artistShown: boolean;
  albumShown: boolean;
}

const noLibraryAction = () => undefined;

/** Library cell actions for the queue: only read-only cells are rendered, so none of them is called. */
export const QUEUE_LIBRARY_ACTIONS: LibraryRowActions = {
  play: noLibraryAction,
  toggleFavorite: noLibraryAction,
  addToQueue: noLibraryAction,
  openStats: noLibraryAction,
  rate: noLibraryAction,
  openFolder: noLibraryAction,
  menuEntries: () => [],
};

function titleCell(row: QueueCellRow, env: QueueCellEnv): React.ReactNode {
  const subline = [
    row.artistShown ? null : row.artist || env.loc.player.unknownArtist,
    row.albumShown ? null : row.album,
  ]
    .filter(Boolean)
    .join(' • ');
  return (
    <TrackTitleCell
      title={row.title}
      subline={subline}
      coverSrc={row.cover}
      showCover={row.showCovers}
      compact={row.compact}
      isCurrent={row.isCurrent}
      favorite={row.track?.is_favorite}
    />
  );
}

function qualityCell(row: QueueCellRow): React.ReactNode {
  const { track } = row;
  const hiRes = track ? isHiRes(track) : HI_RES_LABEL.test(row.format);
  const gain = formatReplayGain(track?.replaygain_track_gain);
  const isProvider = isProviderUri(row.uri);
  // A wrapped provider label takes two lines, which leaves no room for a third in a compact row.
  const detail =
    isProvider && row.compact
      ? ''
      : `${formatSampleRate(row.sampleRate ?? 0)}${row.bitDepth ? ` / ${row.bitDepth}-bit` : ''}`;
  // A provider label carries the sample rate too ("YT - OPUS 145kbps 48kHz"): say it once.
  const format = isProvider && detail ? row.format.replace(LABEL_SAMPLE_RATE, '') : row.format;
  return (
    <TrackQualityCell
      format={format}
      hiRes={hiRes}
      formatSuffix={track && hiRes ? ' Hi-Res' : undefined}
      gain={
        gain
          ? {
              label: 'RG',
              title: `ReplayGain: ${gain} (Peak: ${track?.replaygain_track_peak ? track.replaygain_track_peak.toFixed(3) : '1.0'})`,
            }
          : null
      }
      detail={detail}
      longLabel={isProvider}
      compact={row.compact}
    />
  );
}

function pathCell(row: QueueCellRow, env: QueueCellEnv): React.ReactNode {
  const path = stripFileScheme(row.uri);
  if (isProviderUri(row.uri) || isStreamUri(row.uri)) {
    return (
      <span title={path} className="min-w-0 truncate font-mono text-xs text-fg-muted">
        {path}
      </span>
    );
  }
  return (
    <button
      type="button"
      title={`${path} • ${env.loc.queue.openContainingFolder}`}
      onClick={(e) => {
        e.stopPropagation();
        env.actions.openFolder(row.uri, e);
      }}
      className="min-w-0 cursor-pointer truncate font-mono text-xs text-fg-muted underline decoration-line decoration-dotted hover:text-accent-cyan"
    >
      {path}
    </button>
  );
}

function actionsCell(row: QueueCellRow, env: QueueCellEnv): React.ReactNode {
  const { loc, actions } = env;
  // Dimmed until the row is hovered or focused, unless the row is playing or selected.
  const dim = row.isCurrent || row.isSelected ? undefined : 'opacity-45 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100';
  return (
    <div className={cn('flex items-center justify-center gap-0.5', dim)}>
      <IconButton
        size="sm"
        label={loc.queue.playNext}
        onClick={(e) => {
          e.stopPropagation();
          actions.playNext(row.originalIdx, e);
        }}
        className="hover:translate-none hover:shadow-none"
      >
        <ListPlus />
      </IconButton>
      <IconButton
        size="sm"
        label={loc.queue.remove}
        onClick={(e) => {
          e.stopPropagation();
          actions.remove(row.id, e);
        }}
        className="hover:translate-none hover:shadow-none hover:text-accent-red"
      >
        <X />
      </IconButton>
      <IconButton
        size="sm"
        label={loc.queue.moreActions}
        aria-haspopup="menu"
        data-queue-menu-trigger={row.id}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          actions.openMenu(row.originalIdx, row.id, { top: r.top, bottom: r.bottom, left: r.left, right: r.right }, e);
        }}
        className="hover:translate-none hover:shadow-none"
      >
        <MoreVertical />
      </IconButton>
    </div>
  );
}

/** Content of one queue cell. The caller wraps it in the cell box (padding, alignment). */
export function renderQueueCell(id: LibraryColumnId, row: QueueCellRow, env: QueueCellEnv): React.ReactNode {
  switch (id) {
    case 'index':
      return (
        <span className={cn('font-mono text-xs tabular-nums', row.isCurrent ? 'font-bold text-accent-pink' : 'font-semibold text-fg-muted')}>
          {row.trackNumber}
        </span>
      );
    case 'title':
      return titleCell(row, env);
    case 'artist':
      return textCell(row.artist || env.loc.player.unknownArtist);
    case 'album':
      return textCell(row.album);
    case 'quality':
      return qualityCell(row);
    case 'duration':
      return (
        <span className={cn('font-mono text-xs tabular-nums', row.isCurrent ? 'font-bold text-accent-pink' : 'font-semibold text-fg-secondary')}>
          {row.formattedDuration}
        </span>
      );
    case 'path':
      return pathCell(row, env);
    case 'actions':
      return actionsCell(row, env);
    default: {
      // Remaining columns come from the library; items without a library track have nothing to show.
      if (!row.track) return EMPTY_CELL;
      const libraryRow: LibraryCellRow = {
        track: row.track,
        index: row.originalIdx,
        album: row.albumRecord ?? undefined,
        isCurrent: row.isCurrent,
        compact: row.compact,
        showCovers: row.showCovers,
        artistShown: row.artistShown,
        albumShown: row.albumShown,
      };
      return renderLibraryCell(id, libraryRow, env.library);
    }
  }
}
