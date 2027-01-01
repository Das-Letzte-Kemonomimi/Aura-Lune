import React, { useEffect, useState } from 'react';
import { useLivePositionMs } from '../../../state/livePlayback';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import type { BottomPlaybackDockProps } from '../BottomPlaybackDock';

const TIME = 'min-w-11 rounded-md bg-black/30 px-1.5 py-px text-center font-mono text-xs tabular-nums';
const STATE = 'flex min-w-11 items-center justify-center gap-1 rounded-md py-px text-xs font-semibold';
/** The keys that move a range slider. */
const SLIDER_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];

interface LiveProgressProps extends Pick<BottomPlaybackDockProps, 'loc' | 'formatTime'> {
  isPlaying: boolean;
  /** 0 when the engine reports none. */
  enginePositionMs: number;
}

/** How long the listener has been tuned in. Give it the source as `key`, so each one starts at 0. */
function LiveProgress({ loc, formatTime, isPlaying, enginePositionMs }: LiveProgressProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => setElapsedMs((ms) => ms + 1000), 1000);
    return () => clearInterval(timer);
  }, [isPlaying]);

  return (
    <div className="flex w-full items-center gap-2.5" data-testid="dock-live-progress">
      <span className={cn(TIME, 'text-fg')}>{formatTime(Math.max(elapsedMs, enginePositionMs))}</span>
      <div className="h-1.5 flex-1 rounded-full bg-black/30" aria-hidden="true" />
      <span className={cn(STATE, 'bg-black/30 px-1.5 tracking-wider text-accent-pink')}>
        <span aria-hidden="true" className="size-1.5 rounded-full bg-accent-pink motion-safe:animate-pulse" />
        {loc.bottomDock.live}
      </span>
    </div>
  );
}

export type DockProgressProps = Pick<
  BottomPlaybackDockProps,
  'loc' | 'status' | 'isStream' | 'formatTime' | 'onSeekPreview' | 'onSeekCommit' | 'onSeekCancel'
>;

/** Progress slider and timestamps: owns the live position subscription so the dock itself does not tick 10×/s. */
export const DockProgress: React.FC<DockProgressProps> = ({
  loc,
  status,
  isStream,
  formatTime,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
}) => {
  const positionMs = useLivePositionMs(status.position_ms);
  const durationMs = status.duration_ms ?? 0;
  const isPlaying = status.state === 'Playing';

  if (status.is_loading) {
    return (
      <div className="flex w-full items-center gap-2.5" data-testid="dock-loading-progress">
        <span className={cn(TIME, 'text-fg-muted')}>{formatTime(positionMs)}</span>
        <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-black/35" aria-hidden="true">
          <div className="h-full w-full rounded-full bg-linear-to-r from-accent-cyan/30 via-accent-cyan/85 to-accent-pink/60 motion-safe:animate-pulse" />
        </div>
        <span className={cn(STATE, 'border border-accent-cyan/30 bg-accent-cyan/12 px-2 tracking-wide text-accent-cyan')}>
          <span aria-hidden="true" className="size-1.5 rounded-full bg-accent-cyan motion-safe:animate-pulse" />
          {loc.bottomDock.processingTrack}
        </span>
      </div>
    );
  }

  // The engine reports no duration, or 0, for a live stream.
  if (isStream || (isPlaying && durationMs <= 0)) {
    return (
      <LiveProgress
        key={status.current_track?.id}
        loc={loc}
        formatTime={formatTime}
        isPlaying={isPlaying}
        enginePositionMs={positionMs}
      />
    );
  }

  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  return (
    <div className="flex w-full items-center gap-2.5">
      <span className={cn(TIME, 'text-fg')}>{formatTime(positionMs)}</span>
      {/* Previews while it moves and seeks once: on release, or when the key is let go. */}
      <input
        type="range"
        aria-label={loc.bottomDock.seekLabel}
        min={0}
        max={durationMs || 100}
        value={positionMs}
        onChange={(e) => onSeekPreview(Number(e.target.value))}
        onPointerUp={(e) => onSeekCommit(Number(e.currentTarget.value))}
        onPointerCancel={onSeekCancel}
        onKeyUp={(e) => {
          if (SLIDER_KEYS.includes(e.key)) onSeekCommit(Number(e.currentTarget.value));
        }}
        className="h-1.5 min-w-0 flex-1 range-fill"
        style={cssVars({ '--fill': `${progress * 100}%` })}
      />
      <span className={cn(TIME, 'text-fg-muted')}>{formatTime(durationMs)}</span>
    </div>
  );
};
