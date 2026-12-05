import React, { useState } from 'react';
import { Zap, ChevronUp, Maximize2, Minimize2, Mic, ListMusic } from '../../ui/icons';
import { type Translations } from '../../../i18n';
import { type DspEngineType } from '../../../types/player';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { Badge, IconButton, MenuItem, Popover, ToolGroup, type Tone } from '../../ui';
import { textTones, tintedTones } from '../../ui/tones';
import { QUEUE_TOGGLE_ATTR } from '../QueueDrawer';
import { DockVolumeCluster } from './DockVolumeCluster';

/** Colour of each DSP engine (pill, menu icon). */
const ENGINE_TONE: Record<DspEngineType, Tone> = {
  Bypass: 'green',
  RubberBand: 'pink',
  SoundTouch: 'cyan',
};

const DSP_ENGINES: readonly { id: DspEngineType; name: string; desc: (loc: Translations) => string }[] = [
  { id: 'Bypass', name: 'Direct Bypass', desc: (loc) => loc.bottomDock.cleanAudio },
  { id: 'RubberBand', name: 'Rubber Band', desc: () => 'Hi-Fi R3' },
  { id: 'SoundTouch', name: 'SoundTouch', desc: (loc) => loc.bottomDock.fastEngine },
];

export type DockToolsProps = Pick<
  BottomPlaybackDockProps,
  | 'activeTab'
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
  | 'onScrollToTopOrSwitchTab'
  | 'onToggleMiniPlayer'
> & { compact?: boolean };

/** Right rail: DSP engine, lyrics, queue, volume and window controls. */
export const DockTools: React.FC<DockToolsProps> = ({
  compact,
  activeTab,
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
  onScrollToTopOrSwitchTab,
  onToggleMiniPlayer,
}) => {
  const [isDspQuickMenuOpen, setIsDspQuickMenuOpen] = useState(false);
  const closeDspMenu = () => setIsDspQuickMenuOpen(false);
  const dspBypassed = status.engine === 'Bypass';
  const t = loc;
  const queueTitle = `${loc.nav.queue} (${queue.items.length})`;

  return (
    <div className="flex min-w-0 items-center justify-end gap-2.5 max-lg:gap-2">
        <div className="flex items-center gap-1.5 max-lg:hidden">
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
                  'inline-flex items-center rounded-lg border',
                  dspBypassed ? 'border-line bg-white/5 text-fg-muted opacity-60' : tintedTones[ENGINE_TONE[status.engine]],
                )}
                data-bypassed={dspBypassed || undefined}
              >
                <button
                  type="button"
                  onClick={onCycleDspEngine}
                  className="flex items-center gap-1.5 rounded-r-none py-2 pr-3 pl-3.5 text-ui font-bold"
                  title={fmt(
                    loc.bottomDock.dspEngineCycleTooltip,
                    status.engine === 'Bypass'
                      ? `Direct Bypass (${loc.bottomDock.cleanAudio})`
                      : status.engine === 'RubberBand'
                        ? 'Rubber Band (Hi-Fi R3)'
                        : status.engine
                  )}
                >
                  <Zap size={16} fill={dspBypassed ? 'none' : 'currentColor'} />
                  {status.engine === 'RubberBand' ? 'Rubber Band' : status.engine}
                </button>
                <button
                  type="button"
                  onClick={() => setIsDspQuickMenuOpen(!isDspQuickMenuOpen)}
                  aria-expanded={isDspQuickMenuOpen}
                  aria-haspopup="menu"
                  aria-label={loc.bottomDock.selectDspEngineList}
                  title={loc.bottomDock.selectDspEngineList}
                  className="flex items-center rounded-l-none border-l border-line py-2 pr-2.5 pl-1.5"
                >
                  <ChevronUp size={15} className={cn('motion-safe:transition-transform', isDspQuickMenuOpen && 'rotate-180')} />
                </button>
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
  
          {!compact && status.pitch_semitones !== 0 && (
            <Badge
              tone={dspBypassed ? 'neutral' : 'pink'}
              size="sm"
              title={dspBypassed ? `${t.bottomDock.pitchTooltip}: ${t.bottomDock.bypassedTooltip}` : t.bottomDock.pitchTooltip}
              className={cn(dspBypassed && 'opacity-60')}
            >
              {status.pitch_semitones > 0 ? `+${status.pitch_semitones}` : status.pitch_semitones} st
            </Badge>
          )}
          {!compact && status.tempo_ratio !== 1.0 && (
            <Badge
              tone={dspBypassed ? 'neutral' : 'cyan'}
              size="sm"
              title={dspBypassed ? `${t.bottomDock.tempoTooltip}: ${t.bottomDock.bypassedTooltip}` : t.bottomDock.tempoTooltip}
              className={cn(dspBypassed && 'opacity-60')}
            >
              {status.tempo_ratio.toFixed(2)}x
            </Badge>
          )}
        </div>

      <ToolGroup className="flex items-center gap-1">
        <IconButton
          variant="ghost"
          size="toolbar"
          label={loc.bottomDock.lyrics}
          aria-pressed={isLyricsOpen}
          onClick={onOpenLyrics}
          className={cn(isLyricsOpen && 'text-accent-pink')}
        >
          <Mic size={17} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="toolbar"
          label={queueTitle}
          aria-pressed={isQueueOpen}
          onClick={onToggleQueue}
          className={cn(isQueueOpen && 'text-accent-pink')}
          {...{ [QUEUE_TOGGLE_ATTR]: true }}
        >
          <ListMusic size={17} />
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
          <IconButton
            variant="ghost"
            size="toolbar"
            label={activeTab === 'player' ? t.bottomDock.scrollToTop : t.bottomDock.openFullPlayer}
            onClick={onScrollToTopOrSwitchTab}
          >
            {activeTab === 'player' ? <ChevronUp size={18} /> : <Maximize2 size={16} />}
          </IconButton>
          <IconButton
            variant="ghost"
            size="toolbar"
            label={t.bottomDock.maximizeTooltip}
            onClick={onToggleMiniPlayer}
          >
            <Minimize2 size={16} />
          </IconButton>
        </ToolGroup>
    </div>
  );
};
