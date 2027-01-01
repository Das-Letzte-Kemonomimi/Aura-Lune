import React, { useEffect, useRef } from 'react';
import { CassetteTape, Sparkles } from '../ui/icons';
import { vinylSimulator } from '../../utils/vinylSimulator';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { TapeDeckTransport } from './tape-deck/TapeDeckTransport';
import { useReelSpin } from './tape-deck/useReelSpin';
import { useLoFiNoise } from './useLoFiNoise';
import { Chip } from '../ui';
import {
  CASSETTE_SWATCHES,
  STUDIO_TAPES,
  TAPE_THEME_CLASSES,
  TAPE_TYPE_LABELS,
  TAPE_VISUAL_THEMES,
  type TapeSpeed,
  type TapeType,
} from './tapeThemes';

interface TapeDeckWidgetProps {
  loc: Translations;
  isPlaying: boolean;
  positionMs?: number;
  durationMs?: number;
  /** Effective playback speed (DSP tempo × rate), 1 = nominal. */
  speed?: number;
  trackTitle?: string;
  artistName?: string;
  tapeType?: TapeType;
  onTapeTypeChange?: (type: TapeType) => void;
  tapeSpeed?: TapeSpeed;
  onTapeSpeedChange?: (speed: TapeSpeed) => void;
  onOpenLoFi?: () => void;
  /** Writes the song on the cassette label, or in the header of an open-reel deck. */
  showsTrack?: boolean;
  /** Set to false to fade the controls. */
  chromeVisible?: boolean;
}

/** Radius of a full and of an empty tape reel. */
const FULL_RADIUS = 36;
const EMPTY_RADIUS = 15.5;
/** Counter steps per second. */
const COUNTER_RATE: Record<TapeSpeed, number> = { '7.5': 3.2, '3.75': 1.6 };

/** The tape deck of Now Playing and the full player. It fills its container. */
export const TapeDeckWidget: React.FC<TapeDeckWidgetProps> = ({
  loc,
  isPlaying,
  positionMs = 0,
  durationMs = 180_000,
  speed = 1,
  trackTitle,
  artistName,
  tapeType = 'TYPE_II',
  onTapeTypeChange,
  tapeSpeed = '7.5',
  onTapeSpeedChange,
  onOpenLoFi,
  showsTrack = false,
  chromeVisible = true,
}) => {
  const theme = TAPE_VISUAL_THEMES[tapeType];
  const classes = TAPE_THEME_CLASSES[tapeType];

  const progress = durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;
  const wound = progress * (FULL_RADIUS - EMPTY_RADIUS);
  const radii = { left: FULL_RADIUS - wound, right: EMPTY_RADIUS + wound };
  const counter = Math.floor((positionMs / 1000) * COUNTER_RATE[tapeSpeed]) % 10_000;

  const rootRef = useRef<HTMLDivElement>(null);
  // 7½ IPS turns twice as fast as the standard 3¾ IPS
  const reels = useReelSpin({ rootRef, isPlaying, speed: tapeSpeed === '7.5' ? speed : speed / 2, radii });

  const trackLabel = [artistName, trackTitle].filter(Boolean).join(' — ');

  return (
    <div
      ref={rootRef}
      className={cn(
        'relative flex size-full flex-col justify-between overflow-hidden rounded-xl border bg-linear-to-br from-surface via-deep to-ink p-2.5',
        classes.border,
        classes.glow,
      )}
    >
      <div className="flex items-center justify-between gap-1.5 border-b border-line pb-1.5 text-2xs font-bold text-fg-secondary">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <CassetteTape size={13} className={cn('shrink-0', classes.text)} />
          <span className="truncate tracking-wider text-fg">
            {(showsTrack && theme.kind === 'reel' && trackTitle) || loc.player.tapeDeckTitle}
          </span>
          <span className={cn('shrink-0 font-mono text-2xs font-extrabold', classes.text)}>{theme.biasShort}</span>
        </div>

        {/* Mechanical digital counter */}
        <div
          className={cn(
            'shrink-0 rounded-sm border bg-ink px-1.5 py-px font-mono text-xs tracking-widest inset-shadow-well',
            classes.border,
            classes.text,
          )}
          title={loc.player.tapeCounter}
        >
          {String(counter).padStart(4, '0')}
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 w-full items-center justify-center py-1">
        <TapeDeckTransport
          theme={theme}
          isPlaying={isPlaying}
          radii={radii}
          labelText={showsTrack ? trackLabel : ''}
          reels={reels}
        />
      </div>

      <TapeDeckControls
        loc={loc}
        isPlaying={isPlaying}
        tapeType={tapeType}
        onTapeTypeChange={onTapeTypeChange}
        tapeSpeed={tapeSpeed}
        onTapeSpeedChange={onTapeSpeedChange}
        onOpenLoFi={onOpenLoFi}
        visible={chromeVisible}
      />
    </div>
  );
};

interface TapeDeckControlsProps
  extends Pick<
    TapeDeckWidgetProps,
    'loc' | 'isPlaying' | 'onTapeTypeChange' | 'onTapeSpeedChange' | 'onOpenLoFi'
  > {
  tapeType: TapeType;
  tapeSpeed: TapeSpeed;
  visible: boolean;
}

/** Two compact rows under the reels: speed, Lo-Fi and transport, then the tapes. */
const TapeDeckControls: React.FC<TapeDeckControlsProps> = ({
  loc: { player: t },
  isPlaying,
  tapeType,
  onTapeTypeChange,
  tapeSpeed,
  onTapeSpeedChange,
  onOpenLoFi,
  visible,
}) => {
  const noise = useLoFiNoise();
  useEffect(() => vinylSimulator.setPlaybackState(isPlaying), [isPlaying]);
  const classes = TAPE_THEME_CLASSES[tapeType];
  const speeds = [
    { speed: '3.75', label: '3¾ IPS', title: t.tapeSpeedStandard },
    { speed: '7.5', label: '7½ IPS', title: t.tapeSpeedStudio },
  ] as const;
  const selectTape = (type: TapeType) => {
    onTapeTypeChange?.(type);
    vinylSimulator.setMode('tape');
  };

  return (
    <div
      className={cn(
        'flex flex-col gap-1 border-t border-line pt-1.5 text-2xs font-bold transition-opacity duration-300',
        visible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1 rounded-md bg-black/45 p-0.5">
          {speeds.map(({ speed, label, title }) => (
            <Chip
              key={speed}
              size="xs"
              pressed={tapeSpeed === speed}
              onClick={() => onTapeSpeedChange?.(speed)}
              title={title}
              className="px-1.5 text-2xs"
            >
              {label}
            </Chip>
          ))}
          <Chip
            size="xs"
            tone="cyan"
            pressed={noise.enabled}
            onClick={onOpenLoFi}
            title={t.tapeLoFiTooltip}
            className="gap-1 px-1.5 text-2xs"
          >
            <Sparkles />
            {noise.enabled ? `${Math.round(noise.intensity * 100)}%` : 'FX'}
          </Chip>
        </div>

        <div className="flex shrink-0 items-center gap-1 pr-0.5">
          <span
            className={cn(
              'size-1.5 rounded-full transition-colors duration-300',
              isPlaying ? classes.dot : 'bg-fg-muted/50',
            )}
          />
          <span className={cn('font-mono text-2xs font-bold uppercase', isPlaying ? classes.text : 'text-fg-muted')}>
            {isPlaying ? t.play : t.stop}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-1 rounded-md bg-black/45 p-0.5">
        <div className="flex items-center gap-0.5">
          {STUDIO_TAPES.map(({ type, tone, title }) => (
            <Chip
              key={type}
              size="xs"
              tone={tone}
              pressed={tapeType === type}
              onClick={() => selectTape(type)}
              title={t[title]}
              className="px-1.5 text-2xs"
            >
              {TAPE_TYPE_LABELS[type]}
            </Chip>
          ))}
        </div>

        <div className="flex items-center gap-1 pr-0.5">
          {CASSETTE_SWATCHES.map(({ type, label, swatchClass }) => (
            <button
              key={type}
              type="button"
              aria-label={label}
              aria-pressed={tapeType === type}
              title={label}
              onClick={() => selectTape(type)}
              className={cn(
                'size-4.5 rounded-full border motion-safe:transition-transform',
                swatchClass,
                tapeType === type
                  ? 'scale-110 border-white ring-1 ring-white/80'
                  : 'border-white/25 opacity-80 hover:opacity-100',
              )}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
