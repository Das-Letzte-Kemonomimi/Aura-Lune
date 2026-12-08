import React from 'react';
import { cssVars } from '../../../../utils/cssVars';
import type { SlideTheme } from '../recapStoryModel';
import { SLIDE_PALETTES } from './themes';

export interface RecapBackdropProps {
  theme: SlideTheme;
  /** The slide's cover, blurred under the colour. */
  cover: string | null;
}

/** Blob placement: corner, size and how strongly it follows the pointer (`--px`/`--py`, -1..1). */
const BLOBS = [
  { className: '-top-[15%] -left-[10%] size-[55vmax]', depth: 1, colour: 'from' },
  { className: '-right-[15%] -bottom-[20%] size-[60vmax]', depth: -1.4, colour: 'to' },
  { className: 'top-[30%] left-[35%] size-[35vmax]', depth: 2.2, colour: 'blob' },
] as const;

/**
 * The full-bleed stage behind a slide: a dark base, three huge blurred colour blobs that drift on
 * their own, lean toward the pointer (`--px`, `--py`) and swell with the soundtrack (`--level`,
 * 0..1). Those variables are written straight onto an ancestor's style by the story, never through
 * React state, so moving the mouse never re-renders anything.
 */
export const RecapBackdrop = React.memo(function RecapBackdrop({ theme, cover }: RecapBackdropProps) {
  const palette = SLIDE_PALETTES[theme];
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden bg-black" aria-hidden="true">
      {cover && (
        <img
          key={cover}
          src={cover}
          alt=""
          className="absolute inset-0 size-full scale-125 object-cover opacity-35 blur-3xl motion-safe:animate-fade-in"
        />
      )}
      {BLOBS.map((blob, i) => (
        <div
          key={blob.colour}
          className="absolute inset-0 motion-safe:transition-transform motion-safe:duration-700 motion-safe:ease-out"
          style={{
            ...cssVars({ '--depth': blob.depth }),
            transform: 'translate(calc(var(--px, 0) * var(--depth) * 3vmax), calc(var(--py, 0) * var(--depth) * 3vmax))',
          }}
        >
          {/* No transition here: the soundtrack pulse must follow the beat, not lag behind it. */}
          <div className="absolute inset-0" style={{ scale: 'calc(1 + var(--level, 0) * 0.35)' }}>
            <div
              className={`absolute rounded-full opacity-80 blur-[90px] transition-[background-color] duration-700 motion-safe:animate-recap-drift ${blob.className}`}
              style={{ backgroundColor: palette[blob.colour], animationDelay: `${i * -4}s` }}
            />
          </div>
        </div>
      ))}
      {/* Keeps white text at AA contrast over the brightest blob, on light themes too (the base is always black). */}
      <div className="absolute inset-0 bg-black/45" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgb(0_0_0/0.55))]" />
    </div>
  );
});
