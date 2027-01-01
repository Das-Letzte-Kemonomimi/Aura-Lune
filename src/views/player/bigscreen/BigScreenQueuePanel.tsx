import { useMemo } from 'react';
import { ListMusic, X } from '../../../components/ui/icons';
import { EmptyState, IconButton, ScrollList, SectionHeader } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { useQueueTrackLookup } from '../../../hooks/useQueueTrackLookup';
import type { AlbumRecord } from '../../../types/player';
import type { PlaybackQueue, QueueItem } from '../../../types/queue';
import { formatTime } from '../../../utils/timeFormat';
import { resolveQueueTrackMetaFromLookup } from '../queueTrackMeta';
import { resolveUpcomingQueueEntries } from './bigScreenModel';
import { QueueCover } from './QueueCover';

const MAX_SHOWN = 80;

interface BigScreenQueuePanelProps {
  queue: PlaybackQueue;
  albums: AlbumRecord[];
  onPlayQueueIndex: (index: number, item: QueueItem) => void;
  onClose: () => void;
  loc: Translations;
}

export function BigScreenQueuePanel({ queue, albums, onPlayQueueIndex, onClose, loc }: BigScreenQueuePanelProps) {
  const upcoming = useMemo(() => resolveUpcomingQueueEntries(queue, MAX_SHOWN), [queue]);
  const upcomingItems = useMemo(() => upcoming.map(({ item }) => item), [upcoming]);
  const lookup = useQueueTrackLookup(upcomingItems, albums);

  return (
    <div className="flex size-full min-h-0 flex-col overflow-hidden">
      <SectionHeader
        title={loc.bigScreen.upNextQueue}
        count={upcoming.length}
        actions={
          <IconButton label={loc.common.close} onClick={onClose}>
            <X />
          </IconButton>
        }
        className="pb-2"
      />

      <ScrollList className="flex min-h-0 flex-1 flex-col gap-1.5">
        {upcoming.length === 0 && (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState icon={<ListMusic />} title={loc.bigScreen.upNextEmpty} />
          </div>
        )}
        {upcoming.map(({ index, item }, orderPos) => (
          <button
            key={`${item.id}-${index}`}
            type="button"
            data-stationary
            onClick={() => onPlayQueueIndex(index, item)}
            className="flex w-full shrink-0 items-center gap-3 rounded-xl border border-transparent bg-ink/35 px-3 py-2 text-left hover:border-line-accent hover:bg-surface/75"
          >
            <span className="w-5 shrink-0 text-right font-mono text-xs text-fg-muted tabular-nums">{orderPos + 1}</span>
            <QueueCover cover={resolveQueueTrackMetaFromLookup(item, lookup).cover} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-fg">{item.title}</div>
              <div className="truncate text-xs text-fg-secondary">{item.artist || loc.player.unknownArtist}</div>
            </div>
            <span className="shrink-0 font-mono text-xs text-fg-muted tabular-nums">
              {item.duration_ms > 0 ? formatTime(item.duration_ms) : '--:--'}
            </span>
          </button>
        ))}
      </ScrollList>
    </div>
  );
}
