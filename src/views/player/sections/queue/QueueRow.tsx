import React from 'react';
import {
  Check,
  Disc,
  GripVertical,
  ListPlus,
  MoreVertical,
  X,
} from '../../../../components/ui/icons';
import { Badge, IconButton } from '../../../../components/ui';
import { cn } from '../../../../utils/cn';
import { isProviderUri } from '../../../../utils/providerUri';
import { isStreamUri } from '../../../../utils/radioStation';

export interface QueueRowProps {
  id: string;
  displayIdx: number;
  originalIdx: number;
  trackNumber: number;
  title: string;
  artist: string;
  album: string | null;
  uri: string;
  cover: string | null;
  format: string;
  bitDepth: number | null | undefined;
  formattedDuration: string;
  isCurrent: boolean;
  isPlayed: boolean;
  isSelected: boolean;
  isFocused: boolean;
  isBeingDragged: boolean;
  hasAnySelection: boolean;
  canDrag: boolean;
  compactMode: boolean;
  showIndex: boolean;
  showCover: boolean;
  showArtist: boolean;
  showAlbum: boolean;
  showFormatBadge: boolean;
  showPath: boolean;
  showDuration: boolean;
  gridTemplateColumns: string;
  topPx: number;
  rowHeightPx: number;
  unknownArtistLabel: string;
  selectLabel: string;
  dragLabel: string;
  playNextLabel: string;
  removeLabel: string;
  moreLabel: string;
  openFolderTitle: string;
  onRowClick: (originalIdx: number, displayIdx: number, id: string, e: React.MouseEvent) => void;
  onToggleSelect: (originalIdx: number, displayIdx: number, id: string, e: React.MouseEvent) => void;
  onDragPointerDown: (displayIdx: number, id: string, e: React.PointerEvent) => void;
  onPlayNext: (originalIdx: number, e: React.MouseEvent) => void;
  onRemove: (id: string, e: React.MouseEvent) => void;
  onOpenFolder: (uri: string, e: React.MouseEvent) => void;
  onOpenMenu: (originalIdx: number, id: string, anchorRect: { top: number; bottom: number; left: number; right: number }, e: React.MouseEvent) => void;
}

export const QueueRow: React.FC<QueueRowProps> = React.memo(({
  id,
  displayIdx,
  originalIdx,
  trackNumber,
  title,
  artist,
  album,
  uri,
  cover,
  format,
  bitDepth,
  formattedDuration,
  isCurrent,
  isPlayed,
  isSelected,
  isFocused,
  isBeingDragged,
  hasAnySelection,
  canDrag,
  compactMode,
  showIndex,
  showCover,
  showArtist,
  showAlbum,
  showFormatBadge,
  showPath,
  showDuration,
  gridTemplateColumns,
  topPx,
  rowHeightPx,
  unknownArtistLabel,
  selectLabel,
  dragLabel,
  playNextLabel,
  removeLabel,
  moreLabel,
  openFolderTitle,
  onRowClick,
  onToggleSelect,
  onDragPointerDown,
  onPlayNext,
  onRemove,
  onOpenFolder,
  onOpenMenu,
}) => {
  const path = showPath ? uri.replace(/^file:\/\//, '') : '';
  const isRemoteItem = isProviderUri(uri) || isStreamUri(uri);
  const isHiResFormat = /FLAC|WAV|ALAC|96kHz|192kHz|88\.2kHz/i.test(format);

  return (
    <div
      role="option"
      aria-selected={isSelected}
      aria-current={isCurrent ? 'true' : undefined}
      tabIndex={isFocused ? 0 : -1}
      data-queue-row-idx={displayIdx}
      onClick={(e) => onRowClick(originalIdx, displayIdx, id, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenMenu(originalIdx, id, { top: e.clientY, bottom: e.clientY, left: e.clientX, right: e.clientX }, e);
      }}
      style={{
        gridTemplateColumns,
        height: rowHeightPx,
        transform: `translate3d(0, ${topPx}px, 0)`,
      }}
      className={cn(
        'group absolute inset-x-0 top-0 grid contain-strict cursor-pointer items-center gap-3 overflow-hidden rounded-xl border transition-colors duration-150',
        compactMode ? 'px-2.5' : 'px-3',
        isBeingDragged && 'opacity-35',
        isFocused && 'ring-1 ring-inset ring-accent-cyan/70',
        isCurrent
          ? 'border-accent-pink/70 bg-linear-to-r from-accent-pink/20 via-accent-purple/10 to-transparent'
          : isSelected
            ? 'border-accent-purple/60 bg-accent-purple/15'
            : 'border-line bg-white/3 hover:border-line-accent hover:bg-surface-hover',
        isPlayed && !isCurrent && !isSelected && 'opacity-70',
      )}
    >
      {/* Left gutter: selection checkbox + drag handle + optional track number */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          role="checkbox"
          aria-checked={isSelected}
          aria-label={selectLabel}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(originalIdx, displayIdx, id, e);
          }}
          className={cn(
            'grid size-4 shrink-0 place-items-center rounded-sm border transition-opacity hover:translate-none hover:shadow-none',
            isSelected
              ? 'border-accent-purple bg-accent-purple text-on-accent opacity-100'
              : hasAnySelection
                ? 'border-line-accent bg-black/25 text-transparent opacity-100 hover:border-accent-purple'
                : 'border-line-accent bg-black/25 text-transparent opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:border-accent-purple',
          )}
        >
          <Check size={11} stroke={3} />
        </button>

        {canDrag ? (
          <span
            role="presentation"
            title={dragLabel}
            onPointerDown={(e) => onDragPointerDown(displayIdx, id, e)}
            onClick={(e) => e.stopPropagation()}
            className="grid size-4 shrink-0 cursor-grab place-items-center text-fg-muted opacity-35 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 active:cursor-grabbing"
          >
            <GripVertical size={13} />
          </span>
        ) : (
          <span className="size-4 shrink-0" aria-hidden="true" />
        )}

        {showIndex && (
          <span
            className={cn(
              'min-w-6 text-center font-mono text-xs',
              isCurrent ? 'font-bold text-accent-pink' : 'font-semibold text-fg-secondary',
            )}
          >
            {trackNumber}
          </span>
        )}
      </div>

      {/* Album cover thumbnail with async decode */}
      {showCover && (
        <div
          className={cn(
            'relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-linear-135 from-accent-pink/25 to-accent-purple/25',
            isCurrent ? 'border-accent-pink/60' : 'border-line',
            compactMode ? 'size-8' : 'size-10',
          )}
        >
          {cover ? (
            <img
              src={cover}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              className="absolute inset-0 size-full object-cover"
            />
          ) : (
            <Disc size={compactMode ? 14 : 18} className="text-fg-muted/70" aria-hidden="true" />
          )}
        </div>
      )}

      {/* Title and artist */}
      <div className="min-w-0 overflow-hidden">
        <p className={cn('truncate text-fg', compactMode ? 'text-ui' : 'text-sm', isCurrent ? 'font-bold' : 'font-semibold')}>
          {title}
        </p>
        {showArtist && (
          <p className={cn('truncate text-xs', isCurrent ? 'text-accent-cyan' : 'text-fg-muted')}>
            {artist || unknownArtistLabel}
          </p>
        )}
      </div>

      {showAlbum && (
        <span className="truncate text-ui text-fg-secondary">{album || '—'}</span>
      )}

      {showFormatBadge && (
        <div className="min-w-0">
          <Badge
            mono
            size="xs"
            tone={isHiResFormat ? 'cyan' : 'purple'}
            className="max-w-full whitespace-normal wrap-break-word text-left leading-tight"
          >
            {format} {bitDepth ? `${bitDepth}b` : ''}
          </Badge>
        </div>
      )}

      {showPath && (
        isRemoteItem ? (
          <span
            title={path}
            className="truncate font-mono text-xs text-fg-muted"
          >
            {path}
          </span>
        ) : (
          <span
            title={openFolderTitle}
            onClick={(e) => {
              e.stopPropagation();
              onOpenFolder(uri, e);
            }}
            className="cursor-pointer truncate font-mono text-xs text-fg-muted underline decoration-line decoration-dotted hover:text-accent-cyan"
          >
            {path}
          </span>
        )
      )}

      {showDuration && (
        <span
          className={cn(
            'text-right font-mono text-xs',
            isCurrent ? 'font-bold text-accent-pink' : 'font-semibold text-fg-secondary',
          )}
        >
          {formattedDuration}
        </span>
      )}

      {/* Lean row actions: Play Next + Remove + Overflow menu */}
      <div
        className={cn(
          'flex items-center justify-end gap-0.5 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100',
          isCurrent || isSelected ? 'opacity-100' : 'opacity-45',
        )}
      >
        <IconButton
          size="sm"
          label={playNextLabel}
          onClick={(e) => {
            e.stopPropagation();
            onPlayNext(originalIdx, e);
          }}
          className="hover:translate-none hover:shadow-none"
        >
          <ListPlus size={14} />
        </IconButton>
        <IconButton
          size="sm"
          label={removeLabel}
          onClick={(e) => {
            e.stopPropagation();
            onRemove(id, e);
          }}
          className="hover:translate-none hover:shadow-none hover:text-accent-red"
        >
          <X size={14} />
        </IconButton>
        <IconButton
          size="sm"
          label={moreLabel}
          aria-haspopup="menu"
          data-queue-menu-trigger={id}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            onOpenMenu(originalIdx, id, { top: r.top, bottom: r.bottom, left: r.left, right: r.right }, e);
          }}
          className="hover:translate-none hover:shadow-none"
        >
          <MoreVertical size={14} />
        </IconButton>
      </div>
    </div>
  );
});
