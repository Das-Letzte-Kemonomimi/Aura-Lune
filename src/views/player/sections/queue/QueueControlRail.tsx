import React, { useMemo } from 'react';
import {
  Infinity as InfinityIcon,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  X,
} from '../../../../components/ui/icons';
import type { Translations } from '../../../../i18n';
import type { PlaybackQueue } from '../../../../types/queue';
import type { QueueViewMode } from './queueModel';
import {
  Badge,
  Chip,
  IconButton,
  SegmentedControl,
  TextField,
  ToolGroup,
} from '../../../../components/ui';
import { fmt } from '../../../../utils/fmt';
import type { QueueTableConfigApi } from '../../../../hooks/useQueueTableConfig';
import { LibraryColumnPicker } from '../../../library/sections/LibraryColumnPicker';
import type { LibraryColumnId } from '../../../library/sections/libraryColumnsModel';
import { QUEUE_COLUMN_IDS } from './queueColumnsModel';

export interface QueueControlRailProps {
  loc: Translations;
  loopMode: PlaybackQueue['loop_mode'];
  shuffle: boolean;
  infinityQueue: boolean;
  viewMode: QueueViewMode;
  onViewModeChange: (mode: QueueViewMode) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  totalCount: number;
  displayCount: number;
  isSearchFiltering: boolean;
  table: QueueTableConfigApi;
  /** Chosen columns the table is currently too narrow for. */
  hiddenByFit: readonly LibraryColumnId[];
  onCycleLoopMode: () => void;
  onToggleShuffle: () => void;
  onToggleInfinityQueue: () => void;
}

export const QueueControlRail: React.FC<QueueControlRailProps> = React.memo(({
  loc,
  loopMode,
  shuffle,
  infinityQueue,
  viewMode,
  onViewModeChange,
  searchQuery,
  onSearchChange,
  searchInputRef,
  totalCount,
  displayCount,
  isSearchFiltering,
  table,
  hiddenByFit,
  onCycleLoopMode,
  onToggleShuffle,
  onToggleInfinityQueue,
}) => {
  const loopLabel =
    loopMode === 'None'
      ? loc.queue.loopNone
      : loopMode === 'Track'
        ? loc.queue.loopTrack
        : loc.queue.loopQueue;

  const viewItems = useMemo(
    () => [
      { value: 'queue' as const, label: loc.queue.viewQueueOrder },
      { value: 'upNext' as const, label: loc.queue.viewUpNext },
    ],
    [loc.queue.viewQueueOrder, loc.queue.viewUpNext],
  );

  return (
    <ToolGroup className="flex flex-wrap items-center gap-2 p-1.5">
      <div role="group" aria-label={loc.shortcuts.loop} className="flex flex-wrap items-center gap-1">
        <Chip
          className="rounded-xl"
          pressed={loopMode !== 'None'}
          onClick={onCycleLoopMode}
          title={`${loc.shortcuts.loop}: ${loopLabel}`}
        >
          {loopMode === 'Track' ? <Repeat1 /> : <Repeat />}
          {loopLabel}
        </Chip>
        <Chip
          className="rounded-xl"
          tone="cyan"
          pressed={shuffle}
          onClick={onToggleShuffle}
          title={`${loc.shortcuts.shuffle}: ${shuffle ? loc.queue.shuffleOn : loc.queue.shuffleOff}`}
        >
          <Shuffle />
          {shuffle ? loc.queue.shuffleOn : loc.queue.shuffleOff}
        </Chip>
        <Chip
          className="rounded-xl"
          pressed={infinityQueue}
          onClick={onToggleInfinityQueue}
          title={loc.queue.autoDjHint}
        >
          <InfinityIcon />
          {loc.queue.autoDj}
        </Chip>
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        {totalCount > 0 && (
          <>
            <SegmentedControl
              items={viewItems}
              value={viewMode}
              onChange={onViewModeChange}
              label={loc.queue.title}
              size="sm"
              tone="purple"
            />

            <div className="relative flex items-center gap-1.5">
              <div className="w-48 sm:w-52">
                <TextField
                  ref={searchInputRef}
                  size="sm"
                  icon={<Search size={13} />}
                  aria-label={loc.queue.search}
                  placeholder={loc.queue.search}
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  endAction={
                    searchQuery && (
                      <IconButton size="xs" label={loc.common.clear} onClick={() => onSearchChange('')}>
                        <X />
                      </IconButton>
                    )
                  }
                />
              </div>
              {isSearchFiltering && (
                <Badge tone="cyan" size="xs" mono>
                  {fmt(loc.queue.matchCount, String(displayCount), String(totalCount))}
                </Badge>
              )}
            </div>
          </>
        )}

        <LibraryColumnPicker loc={loc} table={table} hiddenByFit={hiddenByFit} columnIds={QUEUE_COLUMN_IDS} />
      </div>
    </ToolGroup>
  );
});
