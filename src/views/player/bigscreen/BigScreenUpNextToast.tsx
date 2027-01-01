import React, { useMemo } from 'react';
import { SkipForward } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { useQueueTrackLookup } from '../../../hooks/useQueueTrackLookup';
import { useLiveSelector } from '../../../state/livePlayback';
import type { AlbumRecord, PlaybackStatus } from '../../../types/player';
import type { PlaybackQueue } from '../../../types/queue';
import { resolveQueueTrackMetaFromLookup } from '../queueTrackMeta';
import { isUpNextWindow, resolveNextTrackEntry } from './bigScreenModel';
import { QueueCover } from './QueueCover';

interface BigScreenUpNextToastProps {
  enabled: boolean;
  status: PlaybackStatus;
  queue: PlaybackQueue;
  albums: AlbumRecord[];
  onNext: () => void;
  loc: Translations;
}

export const BigScreenUpNextToast: React.FC<BigScreenUpNextToastProps> = React.memo(({ enabled, status, queue, albums, onNext, loc }) => {
  // A yes or no: renders only when the last 10 seconds begin and end.
  const inWindow = useLiveSelector(
    (s) => enabled && isUpNextWindow(s.ready ? s.positionMs : status.position_ms, status.duration_ms),
  );
  const next = useMemo(() => (inWindow ? resolveNextTrackEntry(queue)?.item : undefined), [inWindow, queue]);
  const nextItems = useMemo(() => (next ? [next] : []), [next]);
  const lookup = useQueueTrackLookup(nextItems, albums, inWindow);

  if (!next) return null;

  return (
    <button
      type="button"
      onClick={onNext}
      className="absolute right-0 bottom-3 z-20 flex max-w-88 cursor-pointer items-center gap-3 rounded-2xl border border-line-accent bg-ink/95 px-3 py-2 text-left shadow-modal transition-colors hover:border-accent-cyan/50 motion-safe:animate-fade-in"
    >
      <QueueCover cover={resolveQueueTrackMetaFromLookup(next, lookup).cover} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-2xs font-bold tracking-wider text-accent-cyan uppercase">
          <SkipForward size={11} />
          {loc.bigScreen.upNext}
        </div>
        <div className="truncate text-sm font-semibold text-fg">{next.title}</div>
        <div className="truncate text-xs text-fg-secondary">{next.artist || loc.player.unknownArtist}</div>
      </div>
    </button>
  );
});
