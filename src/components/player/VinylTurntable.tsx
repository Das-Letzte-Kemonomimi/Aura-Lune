import React, { useState, useEffect } from 'react';
import { Sparkles } from '../ui/icons';
import { vinylSimulator, type VinylSimConfig } from '../../utils/vinylSimulator';
import { getTranslations, type Language } from '../../i18n';
import { playbackSpeed } from '../../utils/playbackSpeed';
import { cn } from '../../utils/cn';
import { Chip, StatusDot } from '../ui';
import { VinylStage } from './vinyl/VinylStage';
import { rpmReadout, type VinylRpm } from './vinyl/vinylModel';

const AnalogLoFiModal = React.lazy(() =>
  import('../modals/AnalogLoFiModal').then((m) => ({ default: m.AnalogLoFiModal }))
);

interface VinylTurntableProps {
  currentLang?: Language;
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  isPlaying: boolean;
  tempo?: number; // DSP tempo multiplier (e.g. 0.35x - 3.00x)
  rate?: number;  // playback rate multiplier (e.g. 1.0x)
  engine?: string; // current DSP engine: 'Bypass' | 'RubberBand' | 'SoundTouch'
  isDspActive?: boolean; // whether DSP is actively processing (not in Direct Bypass)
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
  /** `stage` fills the height of its container; the record stays as large as fits. */
  variant?: 'deck' | 'stage' | 'cinema';
  chromeVisible?: boolean;
  className?: string;
}

/** Now Playing & Cinema vinyl mode: a turntable plinth holding the record-and-tonearm stage, with the speed switch, Lo-Fi FX and speed readout under it. */
export const VinylTurntable: React.FC<VinylTurntableProps> = ({
  currentLang,
  coverUrl,
  isCoverLoading,
  isPlaying,
  tempo = 1.0,
  rate = 1.0,
  engine = 'Bypass',
  isDspActive,
  bpm,
  progress = 0,
  dspTitle,
  trackTitle,
  artistName,
  onTogglePlayPause,
  rpm: controlledRpm,
  onRpmChange,
  onOpenLoFi,
  variant = 'deck',
  chromeVisible = true,
  className,
}) => {
  const t = getTranslations(currentLang);
  const displayTitle = trackTitle || t.stems.modalTrackDefault || 'Track';
  const displayArtist = artistName || 'Auralune Player';
  const [localRpm, setLocalRpm] = useState<VinylRpm>(33);
  const rpm = controlledRpm ?? localRpm;
  const setRpm = (newRpm: VinylRpm) => {
    setLocalRpm(newRpm);
    onRpmChange?.(newRpm);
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

  useEffect(() => vinylSimulator.subscribe(setSimConfig), []);

  useEffect(() => {
    vinylSimulator.setPlaybackState(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    vinylSimulator.setRpm(rpm);
  }, [rpm]);

  // In Direct Bypass the sound flows bit-perfect at 1.0x, so the record turns at its nominal speed.
  const effectiveSpeed = playbackSpeed({ engine, tempo, rate, isDspActive });

  const readoutTitle = [
    bpm ? `${t.dsp?.tempo || 'Tempo'}: ${bpm} BPM (${Math.round(bpm * effectiveSpeed)} BPM)` : null,
    dspTitle,
  ]
    .filter(Boolean)
    .join('\n');

  const lofiLabel = simConfig.enabled
    ? `${simConfig.mode === 'vinyl' ? t.player.displayVinyl : t.player.displayTape} ${Math.round(simConfig.intensity * 100)}%`
    : 'LO-FI';

  const isCinema = variant === 'cinema';
  const isStage = variant === 'stage';

  return (
    <div
      className={cn(
        'flex w-full flex-col items-center overflow-hidden rounded-3xl border border-line bg-linear-to-br from-surface via-deep to-ink inset-shadow-well transition-shadow duration-700',
        isCinema ? 'gap-3 p-4' : isStage ? 'h-full justify-between gap-1.5 rounded-xl px-3 py-2.5' : 'max-w-69 gap-2.5 p-3.5',
        isPlaying ? 'shadow-halo-xl shadow-accent-pink/20' : 'shadow-panel',
        className,
      )}
    >
      <VinylStage
        className={isStage ? 'm-auto w-[min(100%,calc(100cqh-3.6rem))]' : undefined}
        coverUrl={coverUrl}
        isCoverLoading={isCoverLoading}
        isPlaying={isPlaying}
        speed={effectiveSpeed}
        rpm={rpm}
        progress={progress}
        onTogglePlayPause={onTogglePlayPause}
        label={`${isPlaying ? t.player.pause : t.player.play} • ${displayArtist} - ${displayTitle}`}
      />

      {/* Speed switch, Lo-Fi FX and the live speed readout */}
      <div
        className={cn(
          'flex w-full min-w-0 items-center gap-1.5 transition-opacity duration-300',
          isCinema && !chromeVisible ? 'pointer-events-none opacity-0' : 'pointer-events-auto opacity-100',
        )}
      >
        <div className="flex items-center gap-0.5 rounded-lg bg-black/25 p-0.5">
          <Chip size="xs" pressed={rpm === 33} onClick={() => setRpm(33)} title={t.player.vinylSpeed33} className="px-1.5">
            33⅓
          </Chip>
          <Chip size="xs" pressed={rpm === 45} onClick={() => setRpm(45)} title={t.player.vinylSpeed45} className="px-1.5">
            45
          </Chip>
        </div>

        <Chip
          size="xs"
          tone="cyan"
          pressed={simConfig.enabled}
          onClick={handleOpenLoFi}
          title={t.player.vinylLoFiTooltip}
          className="min-w-0 gap-1"
        >
          <Sparkles />
          <span className="truncate uppercase">{lofiLabel}</span>
        </Chip>

        <span
          title={readoutTitle || undefined}
          className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-2xs whitespace-nowrap text-fg-muted"
        >
          <StatusDot tone={isPlaying ? (rpm === 45 ? 'pink' : 'green') : 'neutral'} className="size-1.5" />
          {rpmReadout(rpm, effectiveSpeed, isPlaying)}
        </span>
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
