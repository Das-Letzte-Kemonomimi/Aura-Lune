import React from 'react';
import { Disc } from '../../ui/icons';
import { cn } from '../../../utils/cn';
import { stageBox, type RecordGeometry } from './vinylModel';

interface VinylRecordProps {
  geometry: RecordGeometry;
  coverUrl?: string | null;
  isPlaying: boolean;
  /** Receives the rotation (`style.transform`) from the stage's inertial spin loop. */
  platterRef: React.RefObject<HTMLDivElement | null>;
}

// Hand-drawn record artwork: the gradients stay inline (artwork, like the tape deck).
// `closest-side` makes every percentage a fraction of the record radius.
const DISC_BACKGROUND = [
  // Flat edge of the record and the silent gaps between tracks.
  'radial-gradient(circle closest-side, transparent 0 54.6%, rgba(0,0,0,0.6) 55% 55.6%, transparent 56% 67.6%, rgba(0,0,0,0.6) 68% 68.6%, transparent 69% 80.6%, rgba(0,0,0,0.6) 81% 81.6%, transparent 82% 96.5%, rgba(255,255,255,0.07) 97% 99%, transparent 99.5%)',
  // Micro-grooves.
  'repeating-radial-gradient(circle closest-side, rgba(255,255,255,0.045) 0 1px, transparent 1px 2.5px)',
  // Glossy black vinyl.
  'radial-gradient(circle closest-side, #24242b 0%, #111115 38%, #09090c 92%, #18181d 98%, #050507 100%)',
].join(', ');

/** Light reflection: it stays still while the record turns underneath, as on a real turntable. */
const SHEEN_BACKGROUND =
  'conic-gradient(from 28deg, transparent 0deg, rgba(255,255,255,0.17) 20deg, transparent 46deg, transparent 180deg, rgba(255,255,255,0.11) 200deg, transparent 226deg)';

/** One faint uneven arc: grooves are symmetric, so this and the label are what show the record turning. */
const SPIN_HINT_BACKGROUND =
  'conic-gradient(from 0deg, transparent 0deg 292deg, rgba(255,255,255,0.05) 312deg, transparent 332deg)';

/** The black record: static grooves and sheen, with only the label and one faint arc turning. */
export const VinylRecord: React.FC<VinylRecordProps> = ({ geometry, coverUrl, isPlaying, platterRef }) => {
  const { centerIn, centerOut, diameter, labelRatio, holeRatio, format } = geometry;
  const radius = diameter / 2;
  // Laid out at its "out" position; while paused it slides back into the sleeve.
  const slideInPct = ((centerIn.x - centerOut.x) / diameter) * 100;

  return (
    <div
      data-format={format}
      className={cn(
        'pointer-events-none absolute rounded-full motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-out',
        isPlaying ? 'delay-0' : 'delay-300',
      )}
      style={{
        ...stageBox(centerOut.x - radius, centerOut.y - radius, diameter, diameter),
        transform: isPlaying ? 'translateX(0)' : `translateX(${slideInPct.toFixed(2)}%)`,
      }}
    >
      {/* Playing glow around the rim (theme accent). */}
      <div
        className={cn(
          'absolute inset-0 rounded-full shadow-halo-xl shadow-accent-pink/25 transition-opacity duration-700',
          isPlaying ? 'opacity-100' : 'opacity-0',
        )}
      />

      <div
        className="absolute inset-0 rounded-full"
        style={{
          background: DISC_BACKGROUND,
          boxShadow: '0 0.5rem 1.5rem rgba(0,0,0,0.6), inset 0 0 0 1px rgba(255,255,255,0.06)',
        }}
      />

      {/* Turning layer: label + spin hint. */}
      <div ref={platterRef} data-testid="vinyl-platter" className="absolute inset-0 rounded-full will-change-transform">
        <div className="absolute inset-0 rounded-full" style={{ background: SPIN_HINT_BACKGROUND }} />
        <div
          className={cn(
            'absolute top-1/2 left-1/2 aspect-square -translate-1/2 overflow-hidden rounded-full',
            !coverUrl && 'flex items-center justify-center bg-accent-gradient',
          )}
          style={{ width: `${labelRatio * 100}%` }}
        >
          {coverUrl ? (
            <img
              key={coverUrl}
              src={coverUrl}
              alt=""
              draggable={false}
              decoding="async"
              data-testid="vinyl-label-cover"
              className="size-full object-cover motion-safe:animate-fade-in"
            />
          ) : (
            <Disc className="size-2/5 text-on-accent/80" />
          )}
          {/* Printed edge of the label. */}
          <div className="absolute inset-0 rounded-full ring-2 ring-black/35 ring-inset" />
        </div>
      </div>

      <div className="absolute inset-0 rounded-full mix-blend-screen" style={{ background: SHEEN_BACKGROUND }} />

      {/* Spindle hole (a 7″ single has the large one, with a centre adapter). */}
      <div
        className="absolute top-1/2 left-1/2 flex aspect-square -translate-1/2 items-center justify-center rounded-full bg-black ring-1 ring-white/30"
        style={{ width: `${holeRatio * 100}%` }}
      >
        {format === 'single' && <div className="size-1/3 rounded-full bg-zinc-300 ring-1 ring-black/40" />}
      </div>
    </div>
  );
};
