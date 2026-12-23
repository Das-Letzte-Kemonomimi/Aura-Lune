import React from 'react';
import { SevenSegment } from '../../../components/player/SevenSegment';
import { useLiveSelector } from '../../../state/livePlayback';
import type { PlayerViewProps } from '../PlayerView';
import { parseBoolean, usePersistedState } from '../../../hooks/usePersistedState';
import { fmt } from '../../../utils/fmt';
import { counterText } from './playerDisplayModel';

export interface PlayerCounterProps {
  loc: PlayerViewProps['loc'];
  formatTime: PlayerViewProps['formatTime'];
  /** Position before the first live status. */
  fallbackPositionMs: number;
  durationMs: number | null;
}

/** Seven-segment song clock. A click switches between the time played and the time left. */
export const PlayerCounter: React.FC<PlayerCounterProps> = ({ loc, formatTime, fallbackPositionMs, durationMs }) => {
  // Whole seconds only, so the counter renders once a second instead of on every status event.
  const live = useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null));
  const seconds = live ?? Math.floor(fallbackPositionMs / 1000);
  const [prefersRemaining, setPrefersRemaining] = usePersistedState('auralune_counter_remaining', false, { parse: parseBoolean });
  // A stream has no end, so there is nothing left to count down.
  const remaining = prefersRemaining && durationMs !== null && durationMs > 0;
  const label = remaining ? loc.player.showElapsed : loc.player.showRemaining;

  return (
    <button
      type="button"
      data-stationary
      onClick={() => setPrefersRemaining(!prefersRemaining)}
      title={label}
      className="flex shrink-0 flex-col items-end gap-0.5 rounded-md"
    >
      <SevenSegment text={counterText(seconds, durationMs, remaining)} />
      <span className="text-xs text-fg-secondary">
        {remaining ? loc.player.timeLeft : durationMs ? fmt(loc.player.timeOf, formatTime(durationMs)) : '--:--'}
      </span>
    </button>
  );
};
