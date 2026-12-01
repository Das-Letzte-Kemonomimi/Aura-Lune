import React, { useMemo, useState } from 'react';
import {
  Infinity as InfinityIcon,
  Repeat,
  Repeat1,
  RotateCcw,
  Search,
  Settings,
  Shuffle,
  SlidersHorizontal,
  Square,
  X,
} from '../../../../components/ui/icons';
import type { Translations } from '../../../../i18n';
import type { PlaybackQueue, QueueColumnConfig } from '../../../../types/queue';
import type { QueueViewMode } from './queueModel';
import {
  Badge,
  Button,
  Chip,
  IconButton,
  Popover,
  SectionHeader,
  SegmentedControl,
  TextField,
} from '../../../../components/ui';
import { fmt } from '../../../../utils/fmt';

const QUEUE_COLUMN_OPTIONS: readonly { key: keyof QueueColumnConfig; label: (t: Translations) => string }[] = [
  { key: 'showIndex', label: (t) => t.queue.colIndex },
  { key: 'showCover', label: (t) => t.queue.colCover },
  { key: 'showArtist', label: (t) => t.queue.colArtist },
  { key: 'showAlbum', label: (t) => t.queue.colAlbum },
  { key: 'showFormatBadge', label: (t) => t.queue.colFormat },
  { key: 'showDuration', label: (t) => t.queue.colDuration },
  { key: 'showPath', label: (t) => t.queue.colPath },
  { key: 'compactMode', label: (t) => t.queue.compactMode },
];

export interface QueueControlRailProps {
  loc: Translations;
  loopMode: PlaybackQueue['loop_mode'];
  shuffle: boolean;
  infinityQueue: boolean;
  stopAfterCurrent: boolean;
  viewMode: QueueViewMode;
  onViewModeChange: (mode: QueueViewMode) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  totalCount: number;
  displayCount: number;
  isSearchFiltering: boolean;
  queueColumns: QueueColumnConfig;
  onToggleQueueColumn: (key: keyof QueueColumnConfig) => void;
  onResetQueueColumns: () => void;
  onCycleLoopMode: () => void;
  onToggleShuffle: () => void;
  onToggleInfinityQueue: () => void;
  onToggleStopAfterCurrent: () => void;
}

export const QueueControlRail: React.FC<QueueControlRailProps> = React.memo(({
  loc,
  loopMode,
  shuffle,
  infinityQueue,
  stopAfterCurrent,
  viewMode,
  onViewModeChange,
  searchQuery,
  onSearchChange,
  searchInputRef,
  totalCount,
  displayCount,
  isSearchFiltering,
  queueColumns,
  onToggleQueueColumn,
  onResetQueueColumns,
  onCycleLoopMode,
  onToggleShuffle,
  onToggleInfinityQueue,
  onToggleStopAfterCurrent,
}) => {
  const [isColumnConfigOpen, setIsColumnConfigOpen] = useState(false);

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
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-black/20 p-1.5">
      <div role="group" aria-label={loc.shortcuts.loop} className="flex flex-wrap items-center gap-1">
        <Chip
          className="rounded-xl"
          pressed={loopMode !== 'None'}
          onClick={onCycleLoopMode}
          title={`${loc.shortcuts.loop}: ${loopLabel}`}
        >
          {loopMode === 'Track' ? <Repeat1 size={14} /> : <Repeat size={14} />}
          {loopLabel}
        </Chip>
        <Chip
          className="rounded-xl"
          tone="cyan"
          pressed={shuffle}
          onClick={onToggleShuffle}
          title={`${loc.shortcuts.shuffle}: ${shuffle ? loc.queue.shuffleOn : loc.queue.shuffleOff}`}
        >
          <Shuffle size={14} />
          {shuffle ? loc.queue.shuffleOn : loc.queue.shuffleOff}
        </Chip>
        <Chip
          className="rounded-xl"
          pressed={infinityQueue}
          onClick={onToggleInfinityQueue}
          title={loc.queue.autoDjHint}
        >
          <InfinityIcon size={14} />
          {loc.queue.autoDj}
        </Chip>
        <Chip
          className="rounded-xl"
          tone="amber"
          pressed={stopAfterCurrent}
          onClick={onToggleStopAfterCurrent}
          title={loc.player.stopAfterCurrentTooltip}
        >
          <Square size={13} fill={stopAfterCurrent ? 'currentColor' : 'none'} />
          {loc.queue.stopAfterTrack}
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
              <div className="relative w-48 sm:w-52">
                <TextField
                  ref={searchInputRef}
                  size="sm"
                  icon={<Search size={13} />}
                  aria-label={loc.queue.search}
                  placeholder={loc.queue.search}
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  className="pr-7"
                />
                {searchQuery && (
                  <IconButton
                    size="sm"
                    label={loc.common.clear}
                    onClick={() => onSearchChange('')}
                    className="absolute top-1/2 right-0.5 size-6 -translate-y-1/2"
                  >
                    <X size={12} />
                  </IconButton>
                )}
              </div>
              {isSearchFiltering && (
                <Badge tone="cyan" size="xs" mono>
                  {fmt(loc.queue.matchCount, String(displayCount), String(totalCount))}
                </Badge>
              )}
            </div>
          </>
        )}

        <Popover
          open={isColumnConfigOpen}
          onClose={() => setIsColumnConfigOpen(false)}
          role="dialog"
          label={loc.queue.customizeTitle}
          align="end"
          className="w-80 gap-3 p-4"
          trigger={
            <Chip
              className="rounded-xl"
              tone="purple"
              pressed={isColumnConfigOpen}
              onClick={() => setIsColumnConfigOpen((prev) => !prev)}
              aria-haspopup="dialog"
            >
              <SlidersHorizontal size={14} />
              {loc.queue.customizeView}
            </Chip>
          }
        >
          <SectionHeader
            icon={<Settings size={15} />}
            title={loc.queue.customizeTitle}
            description={loc.queue.customizeDesc}
            actions={
              <IconButton size="sm" label={loc.common.close} onClick={() => setIsColumnConfigOpen(false)}>
                <X size={15} />
              </IconButton>
            }
          />
          <div className="flex flex-col gap-1">
            {QUEUE_COLUMN_OPTIONS.map((col) => (
              <label
                key={col.key}
                className="flex cursor-pointer items-center justify-between rounded-lg border border-transparent px-2.5 py-2 text-ui text-fg-muted hover:bg-white/5 has-checked:border-accent-purple/35 has-checked:bg-accent-purple/15 has-checked:text-fg"
              >
                {col.label(loc)}
                <input
                  type="checkbox"
                  checked={queueColumns[col.key]}
                  onChange={() => onToggleQueueColumn(col.key)}
                  className="accent-accent-purple"
                />
              </label>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-line pt-3">
            <Button variant="ghost" size="sm" onClick={onResetQueueColumns}>
              <RotateCcw size={12} /> {loc.queue.resetDefaults}
            </Button>
            <Button variant="tinted" tone="purple" size="sm" onClick={() => setIsColumnConfigOpen(false)}>
              {loc.queue.done}
            </Button>
          </div>
        </Popover>
      </div>
    </div>
  );
});
