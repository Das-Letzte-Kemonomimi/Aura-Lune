import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Copy,
  ListMusic,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Plus,
  Shuffle,
  Trash2,
  XCircle,
} from '../../../../components/ui/icons';
import type { Translations } from '../../../../i18n';
import type { QueueCleanupAction } from '../../../../types/queue';
import type { CurrentTrackVisibility } from '../../../../hooks/useQueueVirtualScroll';
import { Badge, Button, IconButton, MenuItem, Popover } from '../../../../components/ui';
import { fmt } from '../../../../utils/fmt';

export interface QueueHeaderProps {
  loc: Translations;
  totalCount: number;
  remainingCount: number;
  totalDurationText: string;
  remainingDurationText: string;
  currentIndex: number | null;
  currentVisibility: CurrentTrackVisibility;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onJumpToPlaying: () => void;
  onPickFiles: () => void;
  onOpenSaveModal: () => void;
  onCleanupQueue: (action: QueueCleanupAction) => void | Promise<void>;
  onClearQueue: () => void;
}

export const QueueHeader: React.FC<QueueHeaderProps> = React.memo(({
  loc,
  totalCount,
  remainingCount,
  totalDurationText,
  remainingDurationText,
  currentIndex,
  currentVisibility,
  isExpanded,
  onToggleExpand,
  onJumpToPlaying,
  onPickFiles,
  onOpenSaveModal,
  onCleanupQueue,
  onClearQueue,
}) => {
  const [toolsOpen, setToolsOpen] = useState(false);

  const countLabel =
    totalCount === 1
      ? loc.queue.itemSingle
      : totalCount >= 2 && totalCount <= 4
        ? loc.queue.itemFew
        : loc.queue.itemMany;

  const canRemovePlayed = currentIndex !== null && currentIndex > 0;
  const canClearUpcoming = remainingCount > 0;
  const canShuffleUpcoming = remainingCount >= 2;
  const canDedupe = totalCount >= 2;

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 @4xl:flex-nowrap">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent-pink/30 bg-linear-135 from-accent-pink/25 to-accent-purple/20 text-accent-pink">
          <ListMusic size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="flex min-w-0 items-center gap-2 whitespace-nowrap text-base leading-tight font-extrabold text-fg sm:text-lg">
            <span className="shrink-0">{loc.queue.title}</span>
            <Badge tone="pink" className="shrink-0">
              {totalCount} {countLabel}
            </Badge>
            {totalCount > 0 && (
              <span className="shrink-0 rounded-full border border-line bg-black/25 px-2 py-0.5 font-mono text-xs font-semibold text-fg-secondary tabular-nums">
                {totalDurationText}
              </span>
            )}
            {totalCount > 0 && remainingCount > 0 && (
              <span className="hidden min-w-0 truncate rounded-full border border-line bg-white/5 px-2 py-0.5 text-xs text-fg-muted tabular-nums sm:inline-block">
                {fmt(loc.queue.remainingSummary, String(remainingCount), remainingDurationText)}
              </span>
            )}
          </h3>
          <p className="mt-0.5 truncate text-xs text-fg-muted">{loc.queue.dragHint}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 @4xl:shrink-0 @4xl:flex-nowrap">
        {(currentVisibility === 'above' || currentVisibility === 'below') && currentIndex !== null && (
          <Button
            variant="tinted"
            tone="pink"
            size="sm"
            onClick={onJumpToPlaying}
            title={fmt(loc.queue.jumpToPlaying, String(currentIndex + 1))}
            className="rounded-xl"
          >
            {currentVisibility === 'above' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
            {fmt(loc.queue.jumpToPlaying, String(currentIndex + 1))}
          </Button>
        )}

        <Button
          variant="tinted"
          tone="cyan"
          size="sm"
          onClick={onPickFiles}
          title={loc.queue.addTracksTooltip}
          className="rounded-xl"
        >
          <Plus size={14} />
          {loc.queue.addTracks}
        </Button>

        {totalCount > 0 && (
          <>
            <Button
              variant="tinted"
              tone="purple"
              size="sm"
              onClick={onOpenSaveModal}
              title={loc.queue.saveAsPlaylistTitle}
              className="rounded-xl"
            >
              <BookmarkPlus size={14} />
              {loc.queue.saveAsPlaylist}
            </Button>

            <IconButton
              size="sm"
              variant="secondary"
              label={isExpanded ? loc.queue.collapseHeight : loc.queue.expandHeight}
              aria-pressed={isExpanded}
              onClick={onToggleExpand}
              className="rounded-xl"
            >
              {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </IconButton>

            <Popover
              open={toolsOpen}
              onClose={() => setToolsOpen(false)}
              align="end"
              label={loc.queue.toolsMenu}
              className="w-56"
              trigger={
                <IconButton
                  size="sm"
                  variant="secondary"
                  label={loc.queue.toolsMenu}
                  aria-haspopup="menu"
                  aria-expanded={toolsOpen}
                  onClick={() => setToolsOpen((prev) => !prev)}
                  className="rounded-xl"
                >
                  <MoreHorizontal size={15} />
                </IconButton>
              }
            >
              <MenuItem
                icon={<XCircle size={14} className="text-fg-muted" />}
                disabled={!canRemovePlayed}
                onClick={() => {
                  setToolsOpen(false);
                  void onCleanupQueue('RemovePlayed');
                }}
              >
                {loc.queue.removePlayed}
              </MenuItem>
              <MenuItem
                icon={<Trash2 size={14} className="text-accent-amber" />}
                disabled={!canClearUpcoming}
                onClick={() => {
                  setToolsOpen(false);
                  void onCleanupQueue('ClearUpcoming');
                }}
              >
                {loc.queue.clearUpcoming}
              </MenuItem>
              <MenuItem
                icon={<Shuffle size={14} className="text-accent-cyan" />}
                disabled={!canShuffleUpcoming}
                onClick={() => {
                  setToolsOpen(false);
                  void onCleanupQueue('ShuffleUpcoming');
                }}
              >
                {loc.queue.shuffleUpcoming}
              </MenuItem>
              <MenuItem
                icon={<Copy size={14} className="text-accent-purple" />}
                disabled={!canDedupe}
                onClick={() => {
                  setToolsOpen(false);
                  void onCleanupQueue('Deduplicate');
                }}
              >
                {loc.queue.removeDuplicates}
              </MenuItem>
              <div className="my-1 border-t border-line" />
              <MenuItem
                icon={<Trash2 size={14} className="text-accent-red" />}
                onClick={() => {
                  setToolsOpen(false);
                  onClearQueue();
                }}
                className="text-accent-red hover:bg-accent-red/15 hover:text-accent-red"
              >
                {loc.queue.clear}
              </MenuItem>
            </Popover>
          </>
        )}
      </div>
    </div>
  );
});
