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
import { Button, IconButton, MenuDivider, MenuItem, Popover, SectionHeader } from '../../../../components/ui';
import { fmt } from '../../../../utils/fmt';

interface QueueHeaderProps {
  loc: Translations;
  totalCount: number;
  remainingCount: number;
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

  // Counted in play order, so a shuffled queue that plays its first row may still have played songs.
  const canRemovePlayed = currentIndex !== null && totalCount - remainingCount > 1;
  const canClearUpcoming = remainingCount > 0;
  const canShuffleUpcoming = remainingCount >= 2;
  const canDedupe = totalCount >= 2;

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 @4xl:flex-nowrap">
      <SectionHeader icon={<ListMusic />} title={loc.queue.title} count={totalCount} className="whitespace-nowrap" />

      <div className="flex flex-wrap items-center gap-2 @4xl:shrink-0 @4xl:flex-nowrap">
        {(currentVisibility === 'above' || currentVisibility === 'below') && currentIndex !== null && (
          <Button size="sm" onClick={onJumpToPlaying}>
            {currentVisibility === 'above' ? <ArrowUp /> : <ArrowDown />}
            {fmt(loc.queue.jumpToPlaying, String(currentIndex + 1))}
          </Button>
        )}

        <Button size="sm" onClick={onPickFiles} title={loc.queue.addTracksTooltip}>
          <Plus />
          {loc.queue.addTracks}
        </Button>

        {totalCount > 0 && (
          <>
            <Button size="sm" onClick={onOpenSaveModal}>
              <BookmarkPlus />
              {loc.queue.saveAsPlaylist}
            </Button>

            <Button variant="danger" size="sm" onClick={onClearQueue}>
              <Trash2 />
              {loc.queue.clear}
            </Button>

            <IconButton
              size="sm"
              variant="secondary"
              label={isExpanded ? loc.queue.collapseHeight : loc.queue.expandHeight}
              aria-pressed={isExpanded}
              onClick={onToggleExpand}
            >
              {isExpanded ? <Minimize2 /> : <Maximize2 />}
            </IconButton>

            <Popover
              open={toolsOpen}
              onClose={() => setToolsOpen(false)}
              closeOnSelect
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
                >
                  <MoreHorizontal />
                </IconButton>
              }
            >
              <MenuItem
                icon={<XCircle />}
                disabled={!canRemovePlayed}
                onClick={() => void onCleanupQueue('RemovePlayed')}
              >
                {loc.queue.removePlayed}
              </MenuItem>
              <MenuItem
                icon={<Trash2 />}
                disabled={!canClearUpcoming}
                onClick={() => void onCleanupQueue('ClearUpcoming')}
              >
                {loc.queue.clearUpcoming}
              </MenuItem>
              <MenuItem
                icon={<Shuffle />}
                disabled={!canShuffleUpcoming}
                onClick={() => void onCleanupQueue('ShuffleUpcoming')}
              >
                {loc.queue.shuffleUpcoming}
              </MenuItem>
              <MenuItem
                icon={<Copy />}
                disabled={!canDedupe}
                onClick={() => void onCleanupQueue('Deduplicate')}
              >
                {loc.queue.removeDuplicates}
              </MenuItem>
              <MenuDivider />
              <MenuItem icon={<Trash2 />} onClick={onClearQueue} danger>
                {loc.queue.clear}
              </MenuItem>
            </Popover>
          </>
        )}
      </div>
    </div>
  );
});
