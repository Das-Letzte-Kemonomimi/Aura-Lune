import React from 'react';
import { Clock } from '../ui/icons';
import { cn } from '../../utils/cn';
import { Badge, Button } from '../ui';
import { LyricLine, type LyricLineProps } from './LyricLine';

export interface LyricLineRowProps extends LyricLineProps {
  index: number;
  isActive: boolean;
  /** Lines between this one and where the song is, capped at `MAX_DISTANCE`. */
  distance: number;
  /** The listener is scrolling through the lyrics, so all of them should be easy to read. */
  browsing: boolean;
  isTarget: boolean;
  isSyncMode: boolean;
  /** Timestamp shown in sync mode. */
  timeLabel: string;
  syncActionLabel: string;
  syncTooltip: string;
  /** Stable handlers (receive the line index). */
  onLineClick: (index: number) => void;
  onSetLineTime: (index: number) => void;
}

/** Lines further away than this look alike, and so are not rendered again. */
export const MAX_DISTANCE = 3;
const DIMMED = ['opacity-75', 'opacity-65', 'opacity-55', 'opacity-45'];

/**
 * One synced lyric line. Memoised: a line renders again only when its own look changes. All lines
 * have one font size and weight; the one being sung stands out by its fill and a small scale, so
 * nothing wraps differently or moves when the song reaches it.
 */
export const LyricLineRow = React.memo(function LyricLineRow({
  index,
  isActive,
  distance,
  browsing,
  isTarget,
  isSyncMode,
  timeLabel,
  syncActionLabel,
  syncTooltip,
  onLineClick,
  onSetLineTime,
  ...line
}: LyricLineRowProps) {
  return (
    <div className={cn('flex max-w-full min-w-0 items-center gap-2.5 rounded-xl', isTarget && 'bg-accent-pink/20')}>
      {/* Timestamp in sync mode */}
      {isSyncMode && (
        <div className="flex shrink-0 items-center gap-1.5 pl-2">
          <Badge mono>{timeLabel}</Badge>
          <Button variant="secondary" size="sm" onClick={() => onSetLineTime(index)} title={syncTooltip} className="text-xxs">
            <Clock /> {syncActionLabel}
          </Button>
        </div>
      )}
      <button
        type="button"
        data-stationary
        data-follow={isActive || undefined}
        aria-current={isActive || undefined}
        // The text itself is cut into pieces, and furigana would be read out twice.
        aria-label={[line.line.text, line.line.translation].filter(Boolean).join('\n')}
        onClick={() => onLineClick(index)}
        className={cn(
          'flex min-w-0 flex-1 justify-center rounded-xl px-4 py-1.5 text-center leading-normal font-bold text-fg',
          'hover:opacity-100 focus-visible:opacity-100 motion-safe:transition-[opacity,scale] motion-safe:duration-300',
          isActive ? 'opacity-100 motion-safe:scale-104' : browsing ? 'opacity-80' : DIMMED[distance],
        )}
      >
        <LyricLine {...line} />
      </button>
    </div>
  );
});
