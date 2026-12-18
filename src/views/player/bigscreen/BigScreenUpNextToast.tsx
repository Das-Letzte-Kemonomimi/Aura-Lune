import React, { useMemo } from 'react';
import { Music, SkipForward } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { useLiveSelector } from '../../../state/livePlayback';
import type { AlbumRecord, TrackRecord } from '../../../types/player';
import type { PlaybackQueue } from '../../../types/queue';
import { coverUrlWithSize } from '../../../utils/mediaUrl';
import { buildQueueTrackLookup, resolveQueueTrackMetaFromLookup } from '../queueTrackMeta';
import { isUpNextWindow, resolveNextTrackEntry } from './bigScreenModel';

export interface BigScreenUpNextToastProps {
  enabled: boolean;
  fallbackPositionMs: number;
  durationMs?: number | null;
  isRadioStream?: boolean;
  queue?: PlaybackQueue;
  tracks?: TrackRecord[];
  albums?: AlbumRecord[];
  onNext?: () => void;
  t: Translations;
}

export const BigScreenUpNextToast: React.FC<BigScreenUpNextToastProps> = React.memo(({
  enabled,
  fallbackPositionMs,
  durationMs,
  isRadioStream = false,
  queue,
  tracks = [],
  albums = [],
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
  const lookup = useMemo(() => (nextEntry ? buildQueueTrackLookup(tracks, albums) : null), [nextEntry, tracks, albums]);

  if (!inWindow || !nextEntry || !lookup) return null;

  const meta = resolveQueueTrackMetaFromLookup(nextEntry.item, lookup);
  const thumb = coverUrlWithSize(meta.cover, 256);

  return (
    <button
      type="button"
      onClick={onNext}
      className="fixed right-6 bottom-5 z-20 flex max-w-88 cursor-pointer items-center gap-3 rounded-2xl border border-line-accent bg-ink/85 px-3 py-2 text-left shadow-modal backdrop-blur-md transition-colors hover:border-accent-cyan/50 motion-safe:animate-fade-in"
    >
      <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-cover-placeholder">
        {thumb ? (
          <img src={thumb} alt="" decoding="async" className="size-full object-cover" />
        ) : (
          <Music size={15} className="text-fg-muted" />
        )}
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
