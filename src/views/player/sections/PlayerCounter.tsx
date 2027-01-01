import { SevenSegment } from '../../../components/player/SevenSegment';
import { useLiveSelector } from '../../../state/livePlayback';
import type { PlayerViewProps } from '../PlayerView';
import { useCounterRemaining } from '../../../hooks/useCounterRemaining';
import { fmt } from '../../../utils/fmt';
import { formatTime } from '../../../utils/timeFormat';
import { counterText } from './playerDisplayModel';

/** Seven-segment song clock. A click switches between the time played and the time left. */
export function PlayerCounter({ loc, status }: Pick<PlayerViewProps, 'loc' | 'status'>) {
  const { position_ms: fallbackPositionMs, duration_ms: durationMs } = status;
  // Whole seconds only, so the counter renders once a second instead of on every status event.
  const live = useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null));
  const seconds = live ?? Math.floor(fallbackPositionMs / 1000);
  const [prefersRemaining, setPrefersRemaining] = useCounterRemaining();
  // A stream has no end, so there is nothing left to count down.
  const remaining = prefersRemaining && durationMs !== null && durationMs > 0;
  const label = remaining ? loc.player.showElapsed : loc.player.showRemaining;

  return (
    <button
      type="button"
      data-stationary
      onClick={() => setPrefersRemaining(!prefersRemaining)}
      title={label}
      className="group/counter flex shrink-0 flex-col items-end gap-0.5 rounded-md"
    >
      <SevenSegment text={counterText(seconds, durationMs, remaining)} />
      <span className="text-xs text-fg-secondary group-hover/counter:text-fg">
        {remaining ? loc.player.timeLeft : durationMs ? fmt(loc.player.timeOf, formatTime(durationMs)) : '--:--'}
      </span>
    </button>
  );
}
