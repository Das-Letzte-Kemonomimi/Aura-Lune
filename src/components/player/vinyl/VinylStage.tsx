import React, { useRef, useState } from 'react';
import { Pause, Play } from '../../ui/icons';
import { useInertialSpin } from '../../../hooks/useInertialSpin';
import { tauFromFrameLerp } from '../../../utils/smoothing';
import { cn } from '../../../utils/cn';
import { VinylRecord } from './VinylRecord';
import { VinylSleeve } from './VinylSleeve';
import { VinylTonearm } from './VinylTonearm';
import { SLEEVE, formatForRpm, platterDegPerSec, recordGeometry, stageBox, tonearmAngle, type VinylRpm } from './vinylModel';

// Direct-drive inertia: ~0.2 s to spin up, ~0.41 s to brake (the former per-frame lerp of 0.08 / 0.04).
const PLATTER_TAU_UP = tauFromFrameLerp(0.08);
const PLATTER_TAU_DOWN = tauFromFrameLerp(0.04);

const SLEEVE_CENTER_LEFT = stageBox(SLEEVE.x + SLEEVE.size / 2, 0, 0, 0).left;

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;

export interface VinylStageProps {
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  isPlaying: boolean;
  /** Effective playback speed (DSP tempo × rate), 1 = nominal. */
  speed?: number;
  /** 33⅓ plays a 12″ LP, 45 a 7″ single. */
  rpm?: VinylRpm;
  /** Track progress 0..1: moves the tonearm from the lead-in to the run-out groove. */
  progress?: number;
  /** Makes the stage a play/pause button. */
  onTogglePlayPause?: () => void;
  /** Accessible name and tooltip of the play/pause button. */
  label?: string;
  className?: string;
}

/**
 * The vinyl artwork shared by Now Playing and Big Screen: the cover as a record sleeve, the record sliding
 * out of it and turning while playing, and a tonearm that tracks the song. The stage keeps an 8:5 ratio and
 * scales with its width.
 */
const VinylStageBase: React.FC<VinylStageProps> = ({
  coverUrl,
  isCoverLoading,
  isPlaying,
  speed = 1,
  rpm = 33,
  progress = 0,
  onTogglePlayPause,
  label,
  className,
}) => {
  const [reduceMotion] = useState(prefersReducedMotion);
  const geometry = recordGeometry(formatForRpm(rpm));
  const armAngle = tonearmAngle({ playing: isPlaying, progress, format: geometry.format });

  const platterRef = useRef<HTMLDivElement | null>(null);
  useInertialSpin({
    targetDegPerSec: isPlaying && !reduceMotion ? platterDegPerSec(rpm) * speed : 0,
    playing: isPlaying,
    tauUp: PLATTER_TAU_UP,
    tauDown: PLATTER_TAU_DOWN,
    target: platterRef,
    apply: (angle) => {
      if (platterRef.current) platterRef.current.style.transform = `rotate(${angle.toFixed(2)}deg)`;
    },
  });

  return (
    <div className={cn('group relative aspect-8/5 w-full select-none', className)}>
      {/* Ambient glow taken from the cover. Static blur; only its opacity changes. */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute overflow-hidden rounded-full blur-2xl transition-opacity duration-700',
          isPlaying ? 'opacity-45' : 'opacity-20',
          !coverUrl && 'bg-accent-gradient',
        )}
        style={stageBox(SLEEVE.x + 8, SLEEVE.y + 8, SLEEVE.size + 52, SLEEVE.size - 16)}
      >
        {coverUrl && <img src={coverUrl} alt="" draggable={false} decoding="async" className="size-full object-cover" />}
      </div>

      <VinylRecord geometry={geometry} coverUrl={coverUrl} isPlaying={isPlaying} platterRef={platterRef} />
      <VinylSleeve coverUrl={coverUrl} isCoverLoading={isCoverLoading} />
      <VinylTonearm angle={armAngle} isPlaying={isPlaying} />

      {onTogglePlayPause && (
        <button
          type="button"
          onClick={onTogglePlayPause}
          aria-label={label}
          title={label}
          // No lift, glow or filter from the base button styles: a filter here would re-composite the turning record.
          className="group/play absolute inset-0 z-30 rounded-xl hover:translate-none hover:shadow-none hover:filter-none active:scale-100"
        >
          {/* Play/pause hint over the centre of the sleeve. */}
          <span
            className="absolute top-1/2 flex size-11 -translate-1/2 items-center justify-center rounded-full bg-black/55 text-fg opacity-0 shadow-panel transition-opacity duration-200 group-hover/play:opacity-100 group-focus-visible/play:opacity-100"
            style={{ left: SLEEVE_CENTER_LEFT }}
          >
            {isPlaying ? <Pause className="size-5" fill="currentColor" /> : <Play className="size-5" fill="currentColor" />}
          </span>
        </button>
      )}
    </div>
  );
};

/** Memoised: all props are primitives or stable callbacks, so live-position re-renders of the parent skip it. */
export const VinylStage = React.memo(VinylStageBase);
