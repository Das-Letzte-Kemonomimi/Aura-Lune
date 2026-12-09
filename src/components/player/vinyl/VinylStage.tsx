import React, { useRef, useState } from 'react';
import { Pause, Play } from '../../ui/icons';
import { useInertialSpin } from '../../../hooks/useInertialSpin';
import { tauFromFrameLerp } from '../../../utils/smoothing';
import { cn } from '../../../utils/cn';
import { VinylRecord } from './VinylRecord';
import { VinylTonearm } from './VinylTonearm';
import { DISH_RIM, RECORD, STAGE_H, STAGE_W, platterDegPerSec, stageBox, tonearmAngle, type VinylRpm } from './vinylModel';

// Direct-drive inertia: ~0.2 s to spin up, ~0.41 s to brake (the former per-frame lerp of 0.08 / 0.04).
const PLATTER_TAU_UP = tauFromFrameLerp(0.08);
const PLATTER_TAU_DOWN = tauFromFrameLerp(0.04);

const RECORD_CENTER_LEFT = stageBox(RECORD.center.x, 0, 0, 0).left;
/** Ambient glow behind the record: a blurred copy of the cover, a little smaller than the record. */
const GLOW_SIZE = RECORD.diameter * 0.84;
const GLOW_BOX = stageBox(RECORD.center.x - GLOW_SIZE / 2, RECORD.center.y - GLOW_SIZE / 2, GLOW_SIZE, GLOW_SIZE);
/** The platter dish the record rests on. */
const DISH_SIZE = RECORD.diameter + DISH_RIM * 2;
const DISH_BOX = stageBox(RECORD.center.x - DISH_SIZE / 2, RECORD.center.y - DISH_SIZE / 2, DISH_SIZE, DISH_SIZE);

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
  /** Platter speed and stylus position: the record keeps its size at 33⅓ and 45, the arm rides a little closer to the label at 45. */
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
 * The vinyl artwork shared by Now Playing and Big Screen: a record on its platter dish with the cover on its
 * label, turning while playing, and a tonearm at the top right that tracks the song. The stage is square and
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
  const armAngle = tonearmAngle({ playing: isPlaying, rpm, progress });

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
    <div className={cn('group relative w-full select-none', className)} style={{ aspectRatio: `${STAGE_W} / ${STAGE_H}` }}>
      {/* Ambient glow taken from the cover. Static blur; only its opacity changes. */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute overflow-hidden rounded-full blur-2xl transition-opacity duration-700',
          isPlaying ? 'opacity-45' : 'opacity-20',
          !coverUrl && 'bg-accent-gradient',
        )}
        style={GLOW_BOX}
      >
        {coverUrl && <img src={coverUrl} alt="" draggable={false} decoding="async" className="size-full object-cover" />}
      </div>

      {/* Platter dish under the record */}
      <div
        aria-hidden="true"
        data-testid="vinyl-dish"
        className="pointer-events-none absolute rounded-full border-4 border-line bg-ink shadow-panel"
        style={DISH_BOX}
      />

      <VinylRecord geometry={RECORD} coverUrl={coverUrl} isCoverLoading={isCoverLoading} isPlaying={isPlaying} platterRef={platterRef} />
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
          {/* Play/pause hint over the centre of the record. */}
          <span
            className="absolute top-1/2 flex size-11 -translate-1/2 items-center justify-center rounded-full bg-black/55 text-fg opacity-0 shadow-panel transition-opacity duration-200 group-hover/play:opacity-100 group-focus-visible/play:opacity-100"
            style={{ left: RECORD_CENTER_LEFT }}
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
