import React from 'react';
import { Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1 } from '../../ui/icons';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { Chip, IconButton } from '../../ui';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';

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
  const titled = useShortcutTitle(loc);
  const shuffleTitle = queue.shuffle ? loc.player.shuffleOn : loc.player.shuffleOff;
  const isPlaying = status.state === 'Playing';
  const playTitle = isPlaying ? loc.bottomDock.pauseTooltip : loc.bottomDock.playTooltip;
  const loopTitle = { Track: loc.player.loopTrack, Queue: loc.player.loopQueue, None: loc.player.loopOff }[queue.loop_mode];

  return (
    <div className="flex items-center gap-2 max-md:gap-1.5">
      <Chip
        pressed={queue.shuffle}
        onClick={onToggleShuffle}
        aria-label={shuffleTitle}
        title={titled('shuffle', shuffleTitle)}
        className={ROUND_TOGGLE}
      >
        <Shuffle className="size-4" />
      </Chip>

      <IconButton
        variant="transport"
        label={loc.bottomDock.prevTooltip}
        title={titled('previousTrack', loc.bottomDock.prevTooltip)}
        onClick={onPrevious}
      >
        <SkipBack />
      </IconButton>

      <IconButton
        variant="primary"
        size="lg"
        onClick={onPlayPause}
        label={playTitle}
        title={titled('playPause', playTitle)}
      >
        {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
      </IconButton>

      <IconButton
        variant="transport"
        label={loc.bottomDock.nextTooltip}
        title={titled('nextTrack', loc.bottomDock.nextTooltip)}
        onClick={onNext}
      >
        <SkipForward />
      </IconButton>

      <Chip
        pressed={queue.loop_mode !== 'None'}
        onClick={onCycleLoopMode}
        aria-label={loopTitle}
        title={titled('loop', loopTitle)}
        className={ROUND_TOGGLE}
      >
        {queue.loop_mode === 'Track' ? <Repeat1 className="size-4" /> : <Repeat className="size-4" />}
        {queue.loop_mode === 'Queue' && (
          <span aria-hidden="true" className="absolute right-1 bottom-1 size-1 rounded-full bg-accent-pink" />
        )}
      </Chip>
    </div>
  );
};
