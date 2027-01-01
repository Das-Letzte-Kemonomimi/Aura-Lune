import React, { useEffect } from 'react';
import { Sparkles } from '../ui/icons';
import { vinylSimulator } from '../../utils/vinylSimulator';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { Chip, StatusDot } from '../ui';
import { useLoFiNoise } from './useLoFiNoise';
import { VinylStage } from './vinyl/VinylStage';
import { rpmReadout, type VinylRpm } from './vinyl/vinylModel';

interface VinylTurntableProps {
  loc: Translations;
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  isPlaying: boolean;
  /** Effective playback speed (DSP tempo × rate), 1 = nominal. */
  speed?: number;
  bpm?: number | null;
  /** Track progress 0..1: the tonearm moves from the lead-in to the run-out groove. */
  progress?: number;
  /** DSP signal path summary, shown in the speed readout's tooltip. */
  dspTitle?: string;
  trackTitle?: string;
  artistName?: string;
  onTogglePlayPause?: () => void;
  rpm?: VinylRpm;
  onRpmChange?: (rpm: VinylRpm) => void;
  onOpenLoFi?: () => void;
  /** Set to false to fade the speed switch, Lo-Fi FX and readout. */
  chromeVisible?: boolean;
}

/**
 * Vinyl mode of Now Playing and the full player: a turntable plinth holding the record-and-tonearm stage,
 * with the speed switch, Lo-Fi FX and speed readout under it. It fills its container.
 */
export const VinylTurntable: React.FC<VinylTurntableProps> = ({
  loc,
  coverUrl,
  isCoverLoading,
  isPlaying,
  speed = 1,
  bpm,
  progress = 0,
  dspTitle,
  trackTitle,
  artistName,
  onTogglePlayPause,
  rpm = 33,
  onRpmChange,
  onOpenLoFi,
  chromeVisible = true,
}) => {
  const t = loc.player;
  const noise = useLoFiNoise();
  useEffect(() => vinylSimulator.setPlaybackState(isPlaying), [isPlaying]);
  useEffect(() => vinylSimulator.setRpm(rpm), [rpm]);

  const song = `${artistName || 'Auralune Player'} - ${trackTitle || loc.stems.modalTrackDefault}`;
  const tempo = bpm ? `${loc.dsp.tempo}: ${bpm} BPM (${Math.round(bpm * speed)} BPM)` : null;
  const noiseName = noise.mode === 'vinyl' ? t.displayVinyl : t.displayTape;
  const playingTone = rpm === 45 ? 'pink' : 'green';

  return (
    <div
      className={cn(
        'flex size-full flex-col items-center justify-between gap-1.5 overflow-hidden rounded-xl border border-line bg-linear-to-br from-surface via-deep to-ink px-3 py-2.5 inset-shadow-well transition-shadow duration-700',
        isPlaying ? 'shadow-halo-xl shadow-accent-pink/20' : 'shadow-panel',
      )}
    >
      <VinylStage
        className="m-auto w-[min(100%,calc(100cqh-3.6rem))]"
        coverUrl={coverUrl}
        isCoverLoading={isCoverLoading}
        isPlaying={isPlaying}
        speed={speed}
        rpm={rpm}
        progress={progress}
        onTogglePlayPause={onTogglePlayPause}
        label={`${isPlaying ? t.pause : t.play} • ${song}`}
      />

      <div
        className={cn(
          'flex w-full min-w-0 items-center gap-1.5 transition-opacity duration-300',
          chromeVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        <div className="flex items-center gap-0.5 rounded-lg bg-black/25 p-0.5">
          <Chip size="xs" pressed={rpm === 33} onClick={() => onRpmChange?.(33)} title={t.vinylSpeed33} className="px-1.5">
            33⅓
          </Chip>
          <Chip size="xs" pressed={rpm === 45} onClick={() => onRpmChange?.(45)} title={t.vinylSpeed45} className="px-1.5">
            45
          </Chip>
        </div>

        <Chip
          size="xs"
          tone="cyan"
          pressed={noise.enabled}
          onClick={onOpenLoFi}
          title={t.vinylLoFiTooltip}
          className="min-w-0 gap-1"
        >
          <Sparkles />
          <span className="truncate uppercase">
            {noise.enabled ? `${noiseName} ${Math.round(noise.intensity * 100)}%` : 'LO-FI'}
          </span>
        </Chip>

        <span
          title={[tempo, dspTitle].filter(Boolean).join('\n') || undefined}
          className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-2xs whitespace-nowrap text-fg-muted"
        >
          <StatusDot tone={isPlaying ? playingTone : 'neutral'} className="size-1.5" />
          {rpmReadout(rpm, speed, isPlaying)}
        </span>
      </div>
    </div>
  );
};
