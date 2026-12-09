import React from 'react';
import { CoverLoadingOverlay } from '../CoverLoadingOverlay';
import { SLEEVE, stageBox } from './vinylModel';

interface VinylSleeveProps {
  coverUrl?: string | null;
  isCoverLoading?: boolean;
}

// Sleeve artwork details stay inline (artwork).
/** Faint ring worn into the sleeve by the record inside it. */
const RING_WEAR = 'radial-gradient(circle closest-side, transparent 0 90%, rgba(255,255,255,0.06) 93%, transparent 96%)';
/** Paper texture of the plain die-cut sleeve. */
const PAPER = 'repeating-linear-gradient(135deg, rgba(255,255,255,0.035) 0 2px, transparent 2px 6px)';
/** Round die-cut hole: the record behind shows through it. */
const DIE_CUT_MASK = 'radial-gradient(circle at 50% 50%, transparent 0 17%, #000 17.5%)';

/** The square album sleeve. Without a cover it becomes a plain die-cut paper sleeve. */
export const VinylSleeve: React.FC<VinylSleeveProps> = ({ coverUrl, isCoverLoading }) => (
  <div
    className="pointer-events-none absolute motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:-translate-y-0.5"
    style={stageBox(SLEEVE.x, SLEEVE.y, SLEEVE.size, SLEEVE.size)}
  >
    {coverUrl ? (
      <div className="absolute inset-0 overflow-hidden rounded-sm bg-deep shadow-halo-lg shadow-black/60">
        <img
          key={coverUrl}
          src={coverUrl}
          alt=""
          draggable={false}
          decoding="async"
          data-testid="vinyl-sleeve-cover"
          className="size-full object-cover motion-safe:animate-fade-in"
        />
        <div className="absolute inset-0" style={{ background: RING_WEAR }} />
        {/* Gloss and the light catching the sleeve edge. */}
        <div className="absolute inset-0 bg-linear-to-br from-white/15 via-transparent to-black/25" />
        <div className="absolute inset-0 rounded-sm ring-1 ring-white/10 ring-inset" />
        {/* Opening on the right edge, where the record slides out. */}
        <div className="absolute inset-y-[3%] right-0 w-[2.5%] bg-linear-to-l from-black/45 to-transparent" />
      </div>
    ) : (
      // The drop shadow sits on a wrapper so it follows the die-cut hole of the masked sleeve.
      <div className="absolute inset-0 drop-shadow-lg">
        <div
          data-testid="vinyl-sleeve-plain"
          className="absolute inset-0 rounded-sm bg-accent-gradient"
          style={{ maskImage: DIE_CUT_MASK, WebkitMaskImage: DIE_CUT_MASK }}
        >
          <div className="absolute inset-0" style={{ background: PAPER }} />
          <div className="absolute inset-0 bg-linear-to-br from-white/20 via-transparent to-black/35" />
          <div className="absolute inset-y-[3%] right-0 w-[2.5%] bg-linear-to-l from-black/40 to-transparent" />
        </div>
      </div>
    )}
    <CoverLoadingOverlay isLoading={isCoverLoading} size="md" roundedClassName="rounded-sm" />
  </div>
);
