import React from 'react';
import { Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1 } from '../../ui/icons';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { Chip, IconButton } from '../../ui';

/** Round transport toggle (shuffle, loop). */
const ROUND_TOGGLE = 'relative size-9 rounded-full p-0';

export type DockTransportProps = Pick<
  BottomPlaybackDockProps,
  'loc' | 'status' | 'queue' | 'onToggleShuffle' | 'onPrevious' | 'onPlayPause' | 'onNext' | 'onCycleLoopMode'
>;

/** Shuffle, previous, play/pause, next and loop. */
export const DockTransport: React.FC<DockTransportProps> = ({
  loc,
  status,
  queue,
  onToggleShuffle,
  onPrevious,
  onPlayPause,
  onNext,
  onCycleLoopMode,
}) => {
  const t = loc;
  const loopTitle =
    queue.loop_mode === 'Track' ? loc.player.loopTrack : queue.loop_mode === 'Queue' ? loc.player.loopQueue : loc.player.loopOff;

  return (
    <div className="flex items-center gap-2 max-md:gap-1.5">
      <Chip
        tone="cyan"
        pressed={queue.shuffle}
        onClick={onToggleShuffle}
        aria-label={queue.shuffle ? loc.player.shuffleOn : loc.player.shuffleOff}
        title={queue.shuffle ? loc.player.shuffleOn : loc.player.shuffleOff}
        className={ROUND_TOGGLE}
      >
        <Shuffle size={16} />
      </Chip>

      <IconButton
        size="md"
        label={t.bottomDock.prevTooltip}
        onClick={onPrevious}
        className="size-9 rounded-full border-transparent bg-white/8 text-fg"
      >
        <SkipBack size={18} />
      </IconButton>

      <IconButton
        variant="primary"
        size="lg"
        onClick={onPlayPause}
        label={status.state === 'Playing' ? t.bottomDock.pauseTooltip : t.bottomDock.playTooltip}
      >
        {status.state === 'Playing' ? (
          <Pause size={19} fill="currentColor" />
        ) : (
          <Play size={19} fill="currentColor" />
        )}
      </IconButton>

      <IconButton
        size="md"
        label={t.bottomDock.nextTooltip}
        onClick={onNext}
        className="size-9 rounded-full border-transparent bg-white/8 text-fg"
      >
        <SkipForward size={18} />
      </IconButton>

      <Chip
        tone="pink"
        pressed={queue.loop_mode !== 'None'}
        onClick={onCycleLoopMode}
        aria-label={loopTitle}
        title={loopTitle}
        className={ROUND_TOGGLE}
      >
        {queue.loop_mode === 'Track' ? <Repeat1 size={16} /> : <Repeat size={16} />}
        {queue.loop_mode === 'Queue' && (
          <span aria-hidden="true" className="absolute right-1 bottom-1 size-1 rounded-full bg-accent-pink" />
        )}
      </Chip>
    </div>
  );
};
