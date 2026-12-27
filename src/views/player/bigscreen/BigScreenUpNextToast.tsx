import React, { useMemo } from 'react';
import { CoverImage } from '../../../components/ui';
import { Music, SkipForward } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { useLiveSelector } from '../../../state/livePlayback';
import type { AlbumRecord } from '../../../types/player';
import type { PlaybackQueue } from '../../../types/queue';
import { coverUrlWithSize } from '../../../utils/mediaUrl';
import { useQueueTrackLookup } from '../../../hooks/useQueueTrackLookup';
import { resolveQueueTrackMetaFromLookup } from '../queueTrackMeta';
import { isUpNextWindow, resolveNextTrackEntry } from './bigScreenModel';

export interface BigScreenUpNextToastProps {
  enabled: boolean;
  fallbackPositionMs: number;
  durationMs?: number | null;
  isRadioStream?: boolean;
  queue?: PlaybackQueue;
  albums?: AlbumRecord[];
  onNext?: () => void;
  t: Translations;
}

const NO_ALBUMS: AlbumRecord[] = [];

export const BigScreenUpNextToast: React.FC<BigScreenUpNextToastProps> = React.memo(({
  enabled,
  fallbackPositionMs,
  durationMs,
  isRadioStream = false,
  queue,
  albums = NO_ALBUMS,
  onNext,
  t,
}) => {
  // Coarse boolean selector: triggers at most once when entering/exiting the final 10 s window.
  const inWindow = useLiveSelector((s) => {
    if (!enabled) return false;
    const pos = s.ready ? s.positionMs : fallbackPositionMs;
    return isUpNextWindow(pos, durationMs, isRadioStream);
  });

  const nextEntry = useMemo(() => (inWindow ? resolveNextTrackEntry(queue) : null), [inWindow, queue]);
  const nextItems = useMemo(() => (nextEntry ? [nextEntry.item] : []), [nextEntry]);
  const lookup = useQueueTrackLookup(nextItems, albums, inWindow);

  if (!inWindow || !nextEntry) return null;

  const meta = resolveQueueTrackMetaFromLookup(nextEntry.item, lookup);
  const thumb = coverUrlWithSize(meta.cover, 256);

  return (
    <button
      type="button"
      onClick={onNext}
      className="absolute right-0 bottom-3 z-20 flex max-w-88 cursor-pointer items-center gap-3 rounded-2xl border border-line-accent bg-ink/95 px-3 py-2 text-left shadow-modal transition-colors hover:border-accent-cyan/50 motion-safe:animate-fade-in"
    >
      <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-cover-placeholder">
        <CoverImage
          src={thumb}
          fallback={<Music size={15} className="text-fg-muted" />}
          decoding="async"
          className="size-full object-cover"
        />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-2xs font-bold tracking-wider text-accent-cyan uppercase">
          <SkipForward size={11} />
          {t.bigScreen.upNext}
        </div>
        <div className="truncate text-sm font-semibold text-fg">
          {nextEntry.item.title}
        </div>
        <div className="truncate text-xs text-fg-secondary">
          {nextEntry.item.artist || t.player.unknownArtist}
        </div>
      </div>
    </button>
  );
});
