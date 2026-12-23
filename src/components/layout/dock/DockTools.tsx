import React from 'react';
import { Maximize2, Minimize2, Mic, ListMusic } from '../../ui/icons';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { cn } from '../../../utils/cn';
import { Badge, IconButton, ToolGroup } from '../../ui';
import { QUEUE_TOGGLE_ATTR } from '../QueueDrawer';
import { DockVolumeCluster } from './DockVolumeCluster';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';

export type DockToolsProps = Pick<
  BottomPlaybackDockProps,
  | 'loc'
  | 'status'
  | 'queue'
  | 'isLyricsOpen'
  | 'onOpenLyrics'
  | 'isQueueOpen'
  | 'onToggleQueue'
  | 'onToggleMute'
  | 'onVolumeChange'
  | 'formatVolumeValue'
  | 'onToggleMiniPlayer'
  | 'onOpenBigScreen'
> & { compact?: boolean };

/**
 * Right rail: pitch/tempo badges, lyrics, queue, volume and window controls. In the three-zone
 * layouts it is a size container and, as it narrows, drops the pitch/tempo badges, then the
 * volume slider.
 */
export const DockTools: React.FC<DockToolsProps> = ({
  compact,
  loc,
  status,
  queue,
  isLyricsOpen,
  onOpenLyrics,
  isQueueOpen,
  onToggleQueue,
  onToggleMute,
  onVolumeChange,
  formatVolumeValue,
  onToggleMiniPlayer,
  onOpenBigScreen,
}) => {
  const titled = useShortcutTitle(loc);
  const dspBypassed = status.engine === 'Bypass';
  const queueTitle = `${loc.nav.queue} (${queue.items.length})`;
  const pitchText = status.pitch_semitones !== 0 ? `${status.pitch_semitones > 0 ? '+' : ''}${status.pitch_semitones} st` : null;
  const tempoText = status.tempo_ratio !== 1.0 ? `${status.tempo_ratio.toFixed(2)}x` : null;
  const showBadges = !compact && Boolean(pitchText || tempoText);

  return (
    <div className={cn('flex min-w-0 items-center justify-end gap-2.5 max-lg:gap-2', !compact && 'lg:@container')}>
      {showBadges && (
        <div className="flex items-center gap-1.5 max-lg:hidden @max-[18rem]:hidden">
          {pitchText && (
            <Badge
              tone={dspBypassed ? 'neutral' : 'cyan'}
              size="sm"
              title={dspBypassed ? `${loc.bottomDock.pitchTooltip}: ${loc.bottomDock.bypassedTooltip}` : loc.bottomDock.pitchTooltip}
              className={cn('@max-[28rem]:hidden', dspBypassed && 'opacity-60')}
            >
              {pitchText}
            </Badge>
          )}
          {tempoText && (
            <Badge
              tone={dspBypassed ? 'neutral' : 'cyan'}
              size="sm"
              title={dspBypassed ? `${loc.bottomDock.tempoTooltip}: ${loc.bottomDock.bypassedTooltip}` : loc.bottomDock.tempoTooltip}
              className={cn('@max-[28rem]:hidden', dspBypassed && 'opacity-60')}
            >
              {tempoText}
            </Badge>
          )}
        </div>
      )}

      <ToolGroup className="flex items-center gap-1">
        <IconButton
          variant="ghost"
          size="toolbar"
          label={loc.bottomDock.lyrics}
          title={titled('lyrics', loc.bottomDock.lyrics)}
          onClick={onOpenLyrics}
          className={cn(isLyricsOpen && 'bg-accent-purple/35 text-fg')}
        >
          <Mic />
        </IconButton>
        <IconButton
          variant="ghost"
          size="toolbar"
          label={queueTitle}
          title={titled('queue', queueTitle)}
          aria-pressed={isQueueOpen}
          onClick={onToggleQueue}
          className={cn(isQueueOpen && 'bg-accent-purple/35 text-fg')}
          {...{ [QUEUE_TOGGLE_ATTR]: true }}
        >
          <ListMusic />
        </IconButton>
      </ToolGroup>

      <DockVolumeCluster
        volumeFallback={status.volume}
        loc={loc}
        onToggleMute={onToggleMute}
        onVolumeChange={onVolumeChange}
        formatVolumeValue={formatVolumeValue}
      />

      <ToolGroup className="flex items-center gap-1">
        <IconButton variant="ghost" size="toolbar" label={loc.nav.miniPlayer} title={titled('miniPlayer', loc.nav.miniPlayer)} onClick={onToggleMiniPlayer}>
          <Minimize2 />
        </IconButton>
        <IconButton variant="ghost" size="toolbar" label={loc.bottomDock.maximizeTooltip} onClick={onOpenBigScreen}>
          <Maximize2 />
        </IconButton>
      </ToolGroup>
    </div>
  );
};
