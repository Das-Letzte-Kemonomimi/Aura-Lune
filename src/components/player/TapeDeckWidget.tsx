import React, { useState, useEffect, useRef } from 'react';
import { CassetteTape, Sparkles } from '../ui/icons';
import { vinylSimulator, type VinylSimConfig } from '../../utils/vinylSimulator';
import { getTranslations, type Language } from '../../i18n';
import { playbackSpeed } from '../../utils/playbackSpeed';
import { cn } from '../../utils/cn';
import { TapeDeckTransport } from './tape-deck/TapeDeckTransport';
import { useReelSpin } from './tape-deck/useReelSpin';
import { Chip } from '../ui';
import {
  CASSETTE_SWATCHES,
  TAPE_THEME_CLASSES,
  TAPE_TYPES,
  TAPE_TYPE_LABELS,
  TAPE_VISUAL_THEMES,
  type TapeType,
} from './tapeThemes';

export { TAPE_TYPES, TAPE_TYPE_LABELS, type TapeType };

const AnalogLoFiModal = React.lazy(() =>
  import('../modals/AnalogLoFiModal').then((m) => ({ default: m.AnalogLoFiModal }))
);

interface TapeDeckWidgetProps {
  currentLang?: Language;
  isPlaying: boolean;
  positionMs?: number;
  durationMs?: number;
  tempo?: number;
  rate?: number;
  engine?: string;
  isDspActive?: boolean;
  trackTitle?: string;
  artistName?: string;
  tapeType?: TapeType;
  onTapeTypeChange?: (type: TapeType) => void;
  tapeSpeed?: '7.5' | '3.75';
  onTapeSpeedChange?: (speed: '7.5' | '3.75') => void;
  onOpenLoFi?: () => void;
  /** Writes the song on the cassette label, or in the header of an open-reel deck. */
  showsTrack?: boolean;
  /** Set to false to fade the controls. */
  chromeVisible?: boolean;
  style?: React.CSSProperties;
  className?: string;
  size?: number;
  /** Fills its container instead of a fixed square. */
  fill?: boolean;
}

export const TapeDeckWidget: React.FC<TapeDeckWidgetProps> = ({
  currentLang,
  isPlaying,
  positionMs = 0,
  durationMs = 180000,
  tempo = 1.0,
  rate = 1.0,
  engine = 'Bypass',
  isDspActive,
  trackTitle,
  artistName,
  tapeType: controlledTapeType,
  onTapeTypeChange,
  tapeSpeed: controlledTapeSpeed,
  onTapeSpeedChange,
  onOpenLoFi,
  showsTrack = false,
  chromeVisible = true,
  style,
  className,
  size,
  fill = false,
}) => {
  const t = getTranslations(currentLang);
  const [localTapeType, setLocalTapeType] = useState<TapeType>('TYPE_II');
  const tapeType = controlledTapeType !== undefined ? controlledTapeType : localTapeType;
  const setTapeType = (type: TapeType) => {
    setLocalTapeType(type);
    onTapeTypeChange?.(type);
    vinylSimulator.setMode('tape');
  };

  const [localTapeSpeed, setLocalTapeSpeed] = useState<'7.5' | '3.75'>('7.5');
  const tapeSpeed = controlledTapeSpeed !== undefined ? controlledTapeSpeed : localTapeSpeed;
  const setTapeSpeed = (speed: '7.5' | '3.75') => {
    setLocalTapeSpeed(speed);
    onTapeSpeedChange?.(speed);
  };

  const [simConfig, setSimConfig] = useState<VinylSimConfig>(() => vinylSimulator.getConfig());
  const [internalLoFiModalOpen, setInternalLoFiModalOpen] = useState(false);

  const handleOpenLoFi = () => {
    if (onOpenLoFi) {
      onOpenLoFi();
    } else {
      setInternalLoFiModalOpen(true);
    }
  };

  useEffect(() => {
    const unsub = vinylSimulator.subscribe(setSimConfig);
    return unsub;
  }, []);

  useEffect(() => {
    vinylSimulator.setPlaybackState(isPlaying);
  }, [isPlaying]);

  const effectiveSpeed = playbackSpeed({ engine, tempo, rate, isDspActive });
  const currentTheme = TAPE_VISUAL_THEMES[tapeType];
  const themeClasses = TAPE_THEME_CLASSES[tapeType];
  const isCassette = currentTheme.kind === 'cassette' && currentTheme.cassette !== undefined;

  // Playback progress (0.0 to 1.0)
  const progress = durationMs > 0 ? Math.min(1.0, Math.max(0.0, positionMs / durationMs)) : 0.0;

  const rootRef = useRef<HTMLDivElement | null>(null);
  // Tape wind radii (the left one shrinks, the right one grows)
  const leftTapeRadius = 36 - progress * 20.5; // 36 -> 15.5
  const rightTapeRadius = 15.5 + progress * 20.5; // 15.5 -> 36

  const reels = useReelSpin({ rootRef, isPlaying, tapeSpeed, effectiveSpeed, leftTapeRadius, rightTapeRadius });

  // Tape counter (4 digits): ticks 2x faster at 7.5 IPS
  const tapeCounterVal = Math.floor((positionMs / 1000) * (tapeSpeed === '7.5' ? 3.2 : 1.6));
  const counterFormatted = String(tapeCounterVal % 10000).padStart(4, '0');

  const resolvedSize = fill ? undefined : (size ?? 265);
  const trackLabel = [artistName, trackTitle].filter(Boolean).join(' — ') || undefined;

  return (
    <div
      ref={rootRef}
      className={cn(
        'relative flex flex-col justify-between overflow-hidden border bg-linear-to-br from-surface via-deep to-ink p-2.5',
        fill ? 'size-full rounded-xl' : 'aspect-square rounded-2xl',
        themeClasses.border,
        themeClasses.glow,
        className,
      )}
      style={{
        ...(resolvedSize !== undefined ? { width: resolvedSize, height: resolvedSize } : {}),
        ...style,
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-1.5 border-b border-line pb-1.5 text-2xs font-bold text-fg-secondary">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <CassetteTape size={13} className={cn('shrink-0', themeClasses.text)} />
          <span className="truncate tracking-wider text-fg">
            {showsTrack && !isCassette && trackTitle ? trackTitle : t.player.tapeDeckTitle}
          </span>
          <span className={cn('shrink-0 font-mono text-2xs font-extrabold', themeClasses.text)}>
            {currentTheme.biasShort}
          </span>
        </div>

        {/* Mechanical digital counter */}
        <div
          className={cn(
            'shrink-0 rounded-sm border bg-ink px-1.5 py-px font-mono text-xs tracking-widest inset-shadow-well',
            themeClasses.border,
            themeClasses.text,
          )}
          title={t.player.tapeCounter}
        >
          {counterFormatted}
        </div>
      </div>

      {/* Reels and head transport (SVG). Only the active theme's artwork is rendered. */}
      <div className="relative flex min-h-0 flex-1 w-full items-center justify-center py-1">
        <TapeDeckTransport
          theme={currentTheme}
          isPlaying={isPlaying}
          leftTapeRadius={leftTapeRadius}
          rightTapeRadius={rightTapeRadius}
          labelText={showsTrack ? trackLabel : undefined}
          reels={reels}
        />
      </div>

      {/* Bottom control bar: two compact rows that fit cleanly inside 265px */}
      <div
        className={cn(
          'flex flex-col gap-1 border-t border-line pt-1.5 text-2xs font-bold transition-opacity duration-300',
          !chromeVisible ? 'pointer-events-none opacity-0' : 'pointer-events-auto opacity-100',
        )}
      >
        {/* Row 1: Tape speed, Lo-Fi FX, and transport LED */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 rounded-md bg-black/45 p-0.5">
            <Chip
              size="xs"
              pressed={tapeSpeed === '3.75'}
              onClick={() => setTapeSpeed('3.75')}
              title={t.player.tapeSpeedStandard}
              className="px-1.5 text-2xs"
            >
              3¾ IPS
            </Chip>
            <Chip
              size="xs"
              pressed={tapeSpeed === '7.5'}
              onClick={() => setTapeSpeed('7.5')}
              title={t.player.tapeSpeedStudio}
              className="px-1.5 text-2xs"
            >
              7½ IPS
            </Chip>
            <Chip
              size="xs"
              tone="cyan"
              pressed={simConfig.enabled}
              onClick={(e) => {
                e.stopPropagation();
                handleOpenLoFi();
              }}
              title={t.player.tapeLoFiTooltip}
              className="gap-1 px-1.5 text-2xs"
            >
              <Sparkles />
              {simConfig.enabled ? `${Math.round(simConfig.intensity * 100)}%` : 'FX'}
            </Chip>
          </div>

          <div className="flex shrink-0 items-center gap-1 pr-0.5">
            <span
              className={cn(
                'size-1.5 rounded-full transition-colors duration-300',
                isPlaying ? themeClasses.dot : 'bg-fg-muted/50',
              )}
            />
            <span className={cn('font-mono text-2xs font-bold uppercase', isPlaying ? themeClasses.text : 'text-fg-muted')}>
              {isPlaying ? t.player.play : t.player.stop}
            </span>
          </div>
        </div>

        {/* Row 2: Studio tape types (FE-I, CR-II, METAL) + cute cassette swatches */}
        <div className="flex items-center justify-between gap-1 rounded-md bg-black/45 p-0.5">
          <div className="flex items-center gap-0.5">
            <Chip
              size="xs"
              tone="amber"
              pressed={tapeType === 'TYPE_I'}
              onClick={() => setTapeType('TYPE_I')}
              title={t.player.tapeTypeFerric}
              className="px-1.5 text-2xs"
            >
              FE-I
            </Chip>
            <Chip
              size="xs"
              tone="cyan"
              pressed={tapeType === 'TYPE_II'}
              onClick={() => setTapeType('TYPE_II')}
              title={t.player.tapeTypeChrome}
              className="px-1.5 text-2xs"
            >
              CR-II
            </Chip>
            <Chip
              size="xs"
              tone="pink"
              pressed={tapeType === 'METAL'}
              onClick={() => setTapeType('METAL')}
              title={t.player.tapeTypeMetal}
              className="px-1.5 text-2xs"
            >
              METAL
            </Chip>
          </div>

          <div className="flex items-center gap-1 pr-0.5">
            {CASSETTE_SWATCHES.map((swatch) => {
              const selected = tapeType === swatch.type;
              return (
                <button
                  key={swatch.type}
                  type="button"
                  aria-label={swatch.label}
                  aria-pressed={selected}
                  title={swatch.label}
                  onClick={() => setTapeType(swatch.type)}
                  className={cn(
                    'size-4.5 rounded-full border motion-safe:transition-transform',
                    swatch.swatchClass,
                    selected ? 'scale-110 border-white ring-1 ring-white/80' : 'border-white/25 opacity-80 hover:opacity-100',
                  )}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Standalone pop-up modal (when there is no parent handler) */}
      {internalLoFiModalOpen && (
        <React.Suspense fallback={null}>
          <AnalogLoFiModal
            isOpen={internalLoFiModalOpen}
            onClose={() => setInternalLoFiModalOpen(false)}
            isPlaying={isPlaying}
            currentLang={currentLang}
          />
        </React.Suspense>
      )}
    </div>
  );
};
