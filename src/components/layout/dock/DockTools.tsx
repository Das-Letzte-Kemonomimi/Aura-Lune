import React, { useState } from 'react';
import { Zap, ChevronUp, Maximize2, Minimize2, Mic, ListMusic } from '../../ui/icons';
import { type Translations } from '../../../i18n';
import { type DspEngineType } from '../../../types/player';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { Badge, Button, IconButton, MenuItem, Popover, ToolGroup, type Tone } from '../../ui';
import { textTones, tintedTones } from '../../ui/tones';
import { isBitPerfect } from '../../../utils/bitPerfect';
import { QUEUE_TOGGLE_ATTR } from '../QueueDrawer';
import { DockVolumeCluster } from './DockVolumeCluster';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';

/** Colour of each DSP engine (pill, menu icon). */
const ENGINE_TONE: Record<DspEngineType, Tone> = {
  Bypass: 'green',
  RubberBand: 'cyan',
  SoundTouch: 'cyan',
};

const DSP_ENGINES: readonly { id: DspEngineType; name: string; desc: (loc: Translations) => string }[] = [
  { id: 'Bypass', name: 'Direct Bypass', desc: (loc) => loc.bottomDock.cleanAudio },
  { id: 'RubberBand', name: 'Rubber Band', desc: () => 'Hi-Fi R3' },
  { id: 'SoundTouch', name: 'SoundTouch', desc: (loc) => loc.bottomDock.fastEngine },
];

export type DockToolsProps = Pick<
  BottomPlaybackDockProps,
  | 'loc'
  | 'status'
  | 'queue'
  | 'isLyricsOpen'
  | 'onOpenLyrics'
  | 'isQueueOpen'
  | 'onToggleQueue'
  | 'onCycleDspEngine'
  | 'onSelectDspEngine'
  | 'onToggleMute'
  | 'onVolumeChange'
  | 'formatVolumeValue'
  | 'onToggleMiniPlayer'
  | 'onOpenBigScreen'
  | 'onOpenPlayer'
> & { compact?: boolean };

/**
 * Right rail: DSP engine, lyrics, queue, volume and window controls. In the three-zone
 * layouts it is a size container and, as it narrows, drops the engine name, then the
 * pitch/tempo badges, then the volume slider, then the DSP button.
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
  onCycleDspEngine,
  onSelectDspEngine,
  onToggleMute,
  onVolumeChange,
  formatVolumeValue,
  onToggleMiniPlayer,
  onOpenBigScreen,
  onOpenPlayer,
}) => {
  const titled = useShortcutTitle(loc);
  const [isDspQuickMenuOpen, setIsDspQuickMenuOpen] = useState(false);
  const closeDspMenu = () => setIsDspQuickMenuOpen(false);
  const dspBypassed = status.engine === 'Bypass';
  const queueTitle = `${loc.nav.queue} (${queue.items.length})`;
  const pitchText = status.pitch_semitones !== 0 ? `${status.pitch_semitones > 0 ? '+' : ''}${status.pitch_semitones} st` : null;
  const tempoText = status.tempo_ratio !== 1.0 ? `${status.tempo_ratio.toFixed(2)}x` : null;
  const engineDetail =
    status.engine === 'Bypass'
      ? `Direct Bypass (${loc.bottomDock.cleanAudio})`
      : status.engine === 'RubberBand'
        ? 'Rubber Band (Hi-Fi R3)'
        : status.engine;

  return (
    <div className={cn('flex min-w-0 items-center justify-end gap-2.5 max-lg:gap-2', !compact && 'lg:@container')}>
      <div className="flex items-center gap-1.5 max-lg:hidden @max-[18rem]:hidden">
        <Popover
          open={isDspQuickMenuOpen}
          onClose={closeDspMenu}
          side="top"
          align="end"
          label={loc.bottomDock.selectDspEngine}
          className="min-w-51"
          trigger={
            <div
              className={cn(
                'inline-flex h-8 items-stretch rounded-lg border',
                dspBypassed ? 'border-line bg-white/5 text-fg-muted opacity-60' : tintedTones[ENGINE_TONE[status.engine]],
              )}
              data-bypassed={dspBypassed || undefined}
            >
              <Button
                variant="ghost"
                onClick={onCycleDspEngine}
                className="gap-1.5 rounded-r-none border-0 py-0 pr-3 font-bold text-inherit hover:text-inherit"
                // Also carries pitch and tempo, for when their badges do not fit.
                title={fmt(loc.bottomDock.dspEngineCycleTooltip, [engineDetail, pitchText, tempoText].filter(Boolean).join(', '))}
              >
                <Zap fill={dspBypassed ? 'none' : 'currentColor'} />
                <span className={cn('@max-xl:sr-only', compact && 'max-2xl:sr-only')}>
                  {status.engine === 'RubberBand' ? 'Rubber Band' : status.engine}
                </span>
              </Button>
              <Button
                variant="ghost"
                onClick={() => setIsDspQuickMenuOpen(!isDspQuickMenuOpen)}
                aria-expanded={isDspQuickMenuOpen}
                aria-haspopup="menu"
                aria-label={loc.bottomDock.selectDspEngineList}
                title={loc.bottomDock.selectDspEngineList}
                className="rounded-l-none border-0 border-l border-line py-0 pr-2.5 pl-1.5 text-inherit hover:text-inherit"
              >
                <ChevronUp className={cn('motion-safe:transition-transform', isDspQuickMenuOpen && 'rotate-180')} />
              </Button>
            </div>
          }
        >
          <div aria-hidden="true" className="px-2 py-1 text-xxs font-semibold text-fg-muted">
            {loc.bottomDock.selectDspEngine}
          </div>
          {DSP_ENGINES.map((eng) => (
            <MenuItem
              key={eng.id}
              selected={status.engine === eng.id}
              icon={<Zap size={15} className={textTones[ENGINE_TONE[eng.id]]} fill={eng.id !== 'Bypass' ? 'currentColor' : 'none'} />}
              onClick={() => {
                onSelectDspEngine(eng.id);
                closeDspMenu();
              }}
            >
              <span className="flex items-center justify-between gap-2">
                {eng.name}
                <span className="text-xxs font-normal text-fg-muted">{eng.desc(loc)}</span>
              </span>
            </MenuItem>
          ))}
        </Popover>

        {!compact && pitchText && (
          <Badge
            tone={dspBypassed ? 'neutral' : 'cyan'}
            size="sm"
            title={dspBypassed ? `${loc.bottomDock.pitchTooltip}: ${loc.bottomDock.bypassedTooltip}` : loc.bottomDock.pitchTooltip}
            className={cn('@max-[28rem]:hidden', dspBypassed && 'opacity-60')}
          >
            {pitchText}
          </Badge>
        )}
        {!compact && tempoText && (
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

      {/* The lamp of the player display, for when that is out of view. */}
      {!isBitPerfect(status) && (
        <Button
          variant="ghost"
          size="xs"
          onClick={onOpenPlayer}
          title={loc.bottomDock.dspLampTooltip}
          className="shrink-0 px-1.5 font-semibold text-lit-cyan text-shadow-lamp hover:text-lit-cyan"
        >
          DSP
        </Button>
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
