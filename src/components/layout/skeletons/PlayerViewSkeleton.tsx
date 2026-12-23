import React from 'react';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import { useStageSize } from '../../../hooks/useStageSize';
import { cn } from '../../../utils/cn';
import { Card, Skeleton, SkeletonLoadingPill } from '../../ui';
import { TrackTableSkeleton } from './shared';

const SPECTRUM_HEIGHTS = [
  'h-5', 'h-8', 'h-12', 'h-9', 'h-14', 'h-10', 'h-7', 'h-11',
  'h-13', 'h-8', 'h-6', 'h-10', 'h-12', 'h-7', 'h-9', 'h-5',
] as const;

/** Now Playing deck: a record, or a plain screen for the square cover, tape deck and VU meters. */
function PlayerVisualSkeleton({ visualMode }: { visualMode: NowPlayingVisualMode }) {
  return (
    <div className="flex size-full items-center justify-center rounded-xl bg-black/30">
      <Skeleton
        tone="purple"
        shape={visualMode === 'turntable' ? 'circle' : undefined}
        className={cn(
          visualMode === 'turntable' && 'size-[min(85cqw,85cqh)]',
          visualMode === 'cover' && 'size-[min(100cqw,100cqh)] rounded-xl',
          (visualMode === 'tape' || visualMode === 'vumeter') && 'size-full rounded-xl',
        )}
      />
    </div>
  );
}

export function PlayerViewSkeleton({
  loadingLabel,
  layoutMaxWidth,
  visualMode = 'cover',
  showLyrics = false,
}: {
  loadingLabel: string;
  layoutMaxWidth: string;
  visualMode?: NowPlayingVisualMode;
  showLyrics?: boolean;
}) {
  const stageRef = React.useRef<HTMLDivElement>(null);
  const stageSize = useStageSize(stageRef);
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="mx-auto flex flex-col gap-4 pb-6 motion-safe:animate-fade-in"
      style={{ maxWidth: layoutMaxWidth }}
    >
      {/* Stage: deck beside the display and faceplate, two tool rows below */}
      <div
        ref={stageRef}
        data-size={stageSize}
        className="player-stage rounded-2xl border border-line bg-surface/80 px-3 pb-3 shadow-panel"
      >
        <div className="flex min-w-0 flex-col gap-2 py-3">
          <Skeleton shape="pill" className="h-8 w-full" />
          <div className="player-deck-body">
            <PlayerVisualSkeleton visualMode={visualMode} />
          </div>
        </div>
        <div className="flex min-w-0 flex-col justify-center gap-2 py-3">
          <div className="flex flex-col gap-2 rounded-xl border border-black bg-glass px-3.5 pt-3 pb-2.5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Skeleton className="h-7 w-3/5 rounded-lg" />
                <Skeleton className="h-4 w-2/5 rounded-md" />
              </div>
              <Skeleton tone="cyan" className="h-8 w-24 rounded-md" />
            </div>
            <div className="flex h-26 items-end gap-1.5 overflow-hidden rounded-xl bg-black/30 px-3 py-2.5 short:h-16">
              {SPECTRUM_HEIGHTS.map((height, idx) => (
                <Skeleton key={idx} tone={idx % 2 === 0 ? 'pink' : 'purple'} className={cn('max-h-full flex-1 rounded-t-sm', height)} />
              ))}
            </div>
            <Skeleton className="h-15 w-full rounded-lg" />
            <Skeleton shape="pill" className="h-1.5 w-full" />
            <div className="flex items-center justify-between gap-3">
              <SkeletonLoadingPill label={loadingLabel} />
              <Skeleton shape="pill" className="h-7 w-44" />
            </div>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-black bg-metal px-2.5 py-1.5">
            <Skeleton shape="pill" className="h-8 w-28" />
            <div className="flex items-center gap-2">
              <Skeleton shape="circle" className="size-9" />
              <Skeleton tone="pink" shape="circle" className="size-14" />
              <Skeleton shape="circle" className="size-9" />
            </div>
            <Skeleton shape="pill" className="h-7 w-32" />
          </div>
        </div>
        <Skeleton className="col-span-full h-18 w-full rounded-xl" />
      </div>

      {/* Queue or lyrics */}
      <Card variant="panel" className="flex flex-col gap-4">
        <div className="flex gap-4">
          <Skeleton className="h-5 w-16 rounded-md" />
          <Skeleton className="h-5 w-16 rounded-md" />
        </div>
        {showLyrics ? (
          <div className="flex h-72 flex-col items-center justify-center gap-3">
            <Skeleton className="h-4 w-64 rounded-md" />
            <Skeleton className="h-6 w-80 max-w-full rounded-lg" />
            <Skeleton className="h-4 w-56 rounded-md" />
          </div>
        ) : (
          <TrackTableSkeleton rows={4} />
        )}
      </Card>
    </div>
  );
}
