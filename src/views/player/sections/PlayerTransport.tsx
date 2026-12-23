import React from 'react';
import { Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from '../../../components/ui/icons';
import { Chip, IconButton } from '../../../components/ui';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';

export type PlayerTransportProps = Pick<
  PlayerViewProps,
  'loc' | 'queue' | 'handleToggleShuffle' | 'handlePrevious' | 'handlePlayPause' | 'handleNext' | 'handleCycleLoopMode'
> & {
  status: PlaybackStatus;
};

/** Shuffle, previous, play/pause, next and repeat on the faceplate. */
export const PlayerTransport: React.FC<PlayerTransportProps> = React.memo(({
  handleCycleLoopMode,
  handleNext,
  handlePlayPause,
  handlePrevious,
  handleToggleShuffle,
  loc,
  queue,
  status,
}) => {
  const titled = useShortcutTitle(loc);
  const playing = status.state === 'Playing';
  const loopLabel =
    queue.loop_mode === 'Track' ? loc.player.loopTrack : queue.loop_mode === 'Queue' ? loc.player.loopQueue : loc.player.loopOff;
  const toggleClass = 'size-9 rounded-full border-transparent bg-transparent p-0';

  return (
    <div className="flex items-center gap-1.5 group-data-[size=narrow]/stage:gap-0">
      <Chip
        pressed={queue.shuffle}
        onClick={handleToggleShuffle}
        aria-label={loc.shortcuts.shuffle}
        title={titled('shuffle', loc.shortcuts.shuffle)}
        className={toggleClass}
      >
        <Shuffle className="size-4.5" />
      </Chip>
      <IconButton size="lg" label={loc.player.previous} onClick={handlePrevious} className="rounded-full text-fg">
        <SkipBack />
      </IconButton>
      <IconButton
        size="xl"
        variant="primary"
        onClick={handlePlayPause}
        label={playing ? loc.player.pause : loc.player.play}
        className="mx-1 short:size-12"
      >
        {playing ? <Pause /> : <Play />}
      </IconButton>
      <IconButton size="lg" label={loc.player.next} onClick={handleNext} className="rounded-full text-fg">
        <SkipForward />
      </IconButton>
      <Chip
        pressed={queue.loop_mode !== 'None'}
        onClick={handleCycleLoopMode}
        aria-label={loopLabel}
        title={loopLabel}
        className={toggleClass}
      >
        {queue.loop_mode === 'Track' ? <Repeat1 className="size-4.5" /> : <Repeat className="size-4.5" />}
      </Chip>
    </div>
  );
});

PlayerTransport.displayName = 'PlayerTransport';
