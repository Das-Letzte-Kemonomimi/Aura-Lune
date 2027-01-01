import { useRef } from 'react';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import { useStageSize } from '../../../hooks/useStageSize';
import { cn } from '../../../utils/cn';
import { Skeleton, SkeletonLoadingPill } from '../../ui';
import { Blocks, LoadingStatus, PanelSkeleton, TrackTableSkeleton } from './shared';

const SPECTRUM_HEIGHTS = [
  'h-5', 'h-8', 'h-12', 'h-9', 'h-14', 'h-10', 'h-7', 'h-11',
  'h-13', 'h-8', 'h-6', 'h-10', 'h-12', 'h-7', 'h-9', 'h-5',
] as const;

/** Now Playing deck: a record, a square cover, or a plain screen for the tape deck and VU meters. */
const DECK_SHAPES: Record<NowPlayingVisualMode, string> = {
  turntable: 'size-[min(85cqw,85cqh)] rounded-full',
  cover: 'size-[min(100cqw,100cqh)] rounded-xl',
  tape: 'size-full rounded-xl',
  vumeter: 'size-full rounded-xl',
};

export function PlayerViewSkeleton({
  label,
  layoutMaxWidth,
  visualMode,
  showLyrics,
}: {
  label: string;
  layoutMaxWidth: string;
  visualMode: NowPlayingVisualMode;
  showLyrics: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const stageSize = useStageSize(stageRef);
  return (
    <LoadingStatus label={label} className="mx-auto pb-6" style={{ maxWidth: layoutMaxWidth }}>
      {/* Stage: deck beside the display and faceplate, two tool rows below */}
      <div
        ref={stageRef}
        data-size={stageSize}
        className="player-stage rounded-2xl border border-line bg-surface/80 px-3 pb-3 shadow-panel"
      >
        <div className="flex min-w-0 flex-col gap-2 py-3">
          <Skeleton shape="pill" className="h-8 w-full" />
          <div className="player-deck-body">
            <div className="flex size-full items-center justify-center rounded-xl bg-black/30">
              <Skeleton tone="purple" className={DECK_SHAPES[visualMode]} />
            </div>
          </div>
        </div>
        <div className="flex min-w-0 flex-col justify-center gap-2 py-3">
          <div className="flex flex-col gap-2 rounded-xl border border-black bg-glass px-3.5 pt-3 pb-2.5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Blocks of={['h-7 w-3/5 rounded-lg', 'h-4 w-2/5 rounded-md']} />
              </div>
              <Skeleton tone="cyan" className="h-8 w-24 rounded-md" />
            </div>
            <div className="flex h-26 items-end gap-1.5 overflow-hidden rounded-xl bg-black/30 px-3 py-2.5 short:h-16">
              {SPECTRUM_HEIGHTS.map((height, index) => (
                <Skeleton
                  key={index}
                  tone={index % 2 === 0 ? 'pink' : 'purple'}
                  className={cn('max-h-full flex-1 rounded-t-sm', height)}
                />
              ))}
            </div>
            <Blocks of={['h-15 w-full rounded-lg', 'h-1.5 w-full rounded-full']} />
            <div className="flex items-center justify-between gap-3">
              <SkeletonLoadingPill label={label} />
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
      <PanelSkeleton className="gap-4">
        <div className="flex gap-4">
          <Blocks of={['h-5 w-16 rounded-md', 'h-5 w-16 rounded-md']} />
        </div>
        {showLyrics ? (
          <div className="flex h-72 flex-col items-center justify-center gap-3">
            <Blocks of={['h-4 w-64 rounded-md', 'h-6 w-80 max-w-full rounded-lg', 'h-4 w-56 rounded-md']} />
          </div>
        ) : (
          <TrackTableSkeleton rows={4} />
        )}
      </PanelSkeleton>
    </LoadingStatus>
  );
}
