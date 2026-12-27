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
import { Badge, CoverImage, EmptyState, IconButton } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { AlbumRecord } from '../../../types/player';
import type { PlaybackQueue, QueueItem } from '../../../types/queue';
import { cn } from '../../../utils/cn';
import { coverUrlWithSize } from '../../../utils/mediaUrl';
import { formatTime } from '../../../utils/timeFormat';
import { useQueueTrackLookup } from '../../../hooks/useQueueTrackLookup';
import { resolveQueueTrackMetaFromLookup } from '../queueTrackMeta';
import { resolveUpcomingQueueEntries } from './bigScreenModel';

export interface BigScreenQueuePanelProps {
  queue?: PlaybackQueue;
  albums?: AlbumRecord[];
  infinityQueue?: boolean;
  onPlayQueueIndex?: (index: number, item: QueueItem) => void;
  onClose: () => void;
  t: Translations;
}

const NO_ALBUMS: AlbumRecord[] = [];

export const BigScreenQueuePanel: React.FC<BigScreenQueuePanelProps> = React.memo(({
  queue,
  albums = NO_ALBUMS,
  infinityQueue = false,
  onPlayQueueIndex,
  onClose,
  t,
}) => {
  const upcoming = useMemo(() => resolveUpcomingQueueEntries(queue, 80), [queue]);
  const upcomingItems = useMemo(() => upcoming.map(({ item }) => item), [upcoming]);
  const lookup = useQueueTrackLookup(upcomingItems, albums);

  return (
    <div className="flex size-full min-h-0 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-2">
          <h2 className="text-md font-bold text-fg">{t.bigScreen.upNextQueue}</h2>
          <Badge tone="neutral" size="xs" mono>
            {upcoming.length}
          </Badge>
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

      {/* Scrollable upcoming list */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto mask-[linear-gradient(to_bottom,transparent_0%,black_5%,black_92%,transparent_100%)] py-3 pr-1">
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
                  <CoverImage
                    src={thumb}
                    fallback={<Music size={15} className="text-fg-muted" />}
                    loading="lazy"
                    decoding="async"
                    className="size-full object-cover"
                  />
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
