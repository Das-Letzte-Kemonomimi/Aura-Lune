import React, { useMemo } from 'react';
import {
  Infinity as InfinityIcon,
  ListMusic,
  Music,
  Repeat,
  Repeat1,
  Shuffle,
  X,
} from '../../../components/ui/icons';
import { Badge, EmptyState, IconButton } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { AlbumRecord, TrackRecord } from '../../../types/player';
import type { PlaybackQueue, QueueItem } from '../../../types/queue';
import { cn } from '../../../utils/cn';
import { coverUrlWithSize } from '../../../utils/mediaUrl';
import { formatTime } from '../../../utils/timeFormat';
import { buildQueueTrackLookup, resolveQueueTrackMetaFromLookup } from '../queueTrackMeta';
import { resolveUpcomingQueueEntries } from './bigScreenModel';

export interface BigScreenQueuePanelProps {
  queue?: PlaybackQueue;
  tracks?: TrackRecord[];
  albums?: AlbumRecord[];
  infinityQueue?: boolean;
  onPlayQueueIndex?: (index: number, item: QueueItem) => void;
  onClose: () => void;
  t: Translations;
}

export const BigScreenQueuePanel: React.FC<BigScreenQueuePanelProps> = React.memo(({
  queue,
  tracks = [],
  albums = [],
  infinityQueue = false,
  onPlayQueueIndex,
  onClose,
  t,
}) => {
  const lookup = useMemo(() => buildQueueTrackLookup(tracks, albums), [tracks, albums]);
  const upcoming = useMemo(() => resolveUpcomingQueueEntries(queue, 80), [queue]);

  const currentItem =
    queue && queue.current_index !== null && queue.current_index >= 0
      ? queue.items[queue.current_index] ?? null
      : null;

  return (
    <div className="flex size-full min-h-0 flex-col overflow-hidden">
      {/* Compact translucent header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/60 bg-ink/45 px-4 py-2.5 backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-lg bg-linear-135 from-accent-cyan to-accent-purple text-on-accent">
            <ListMusic size={17} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-md font-bold text-fg">{t.bigScreen.upNextQueue}</h2>
              <Badge tone="cyan" size="xs" mono>
                {upcoming.length}
              </Badge>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {queue?.shuffle && (
            <Badge tone="cyan" size="xs">
              <Shuffle size={11} />
            </Badge>
          )}
          {queue && queue.loop_mode !== 'None' && (
            <Badge tone="pink" size="xs">
              {queue.loop_mode === 'Track' ? <Repeat1 size={11} /> : <Repeat size={11} />}
            </Badge>
          )}
          {infinityQueue && (
            <Badge tone="purple" size="xs">
              <InfinityIcon size={11} />
            </Badge>
          )}
          <IconButton label={t.common.close} onClick={onClose}>
            <X />
          </IconButton>
        </div>
      </div>

      {/* Currently playing pinned banner */}
      {currentItem && (
        <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-accent-pink/30 bg-accent-pink/10 px-3.5 py-2 backdrop-blur-sm">
          <span className="shrink-0 text-2xs font-bold tracking-wider text-accent-pink uppercase">
            {t.bigScreen.nowPlayingLabel}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">
            {currentItem.title}
          </span>
          <span className="hidden truncate text-xs text-fg-secondary sm:inline">
            {currentItem.artist}
          </span>
        </div>
      )}

      {/* Scrollable upcoming list */}
      <div className="mt-2 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto mask-[linear-gradient(to_bottom,transparent_0%,black_5%,black_92%,transparent_100%)] py-3 pr-1">
        {upcoming.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState icon={<ListMusic size={28} />} title={t.bigScreen.upNextEmpty} />
          </div>
        ) : (
          upcoming.map(({ index, item }, orderPos) => {
            const meta = resolveQueueTrackMetaFromLookup(item, lookup);
            const thumb = coverUrlWithSize(meta.cover, 256);

            return (
              <button
                key={`${item.id}-${index}`}
                type="button"
                disabled={!onPlayQueueIndex}
                onClick={() => onPlayQueueIndex?.(index, item)}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-xl border border-transparent bg-ink/35 px-3 py-2 text-left transition-colors',
                  onPlayQueueIndex && 'cursor-pointer hover:border-line-accent hover:bg-surface/75',
                )}
              >
                <span className="w-5 shrink-0 text-right font-mono text-xs text-fg-muted tabular-nums">
                  {orderPos + 1}
                </span>

                <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-cover-placeholder">
                  {thumb ? (
                    <img src={thumb} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                  ) : (
                    <Music size={15} className="text-fg-muted" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-fg group-hover:text-accent-cyan">
                    {item.title}
                  </div>
                  <div className="truncate text-xs text-fg-secondary">
                    {item.artist || t.player.unknownArtist}
                  </div>
                </div>

                <span className="shrink-0 font-mono text-xs text-fg-muted tabular-nums">
                  {item.duration_ms > 0 ? formatTime(item.duration_ms) : '--:--'}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
});
