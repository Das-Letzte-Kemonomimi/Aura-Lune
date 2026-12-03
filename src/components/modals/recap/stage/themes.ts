import type { SlideTheme } from '../recapStoryModel';

/**
 * The live theme accents behind each Recap colour scheme: two for the gradient, one for the
 * blobs. They are CSS variable names, so a theme switch recolours the story too.
 */
export interface SlidePalette {
  from: string;
  to: string;
  blob: string;
}

export const SLIDE_PALETTES: Record<SlideTheme, SlidePalette> = {
  dusk: { from: 'var(--accent-pink)', to: 'var(--accent-purple)', blob: 'var(--accent-cyan)' },
  lagoon: { from: 'var(--accent-cyan)', to: 'var(--accent-green)', blob: 'var(--accent-purple)' },
  ember: { from: 'var(--accent-amber)', to: 'var(--accent-pink)', blob: 'var(--accent-purple)' },
  aurora: { from: 'var(--accent-purple)', to: 'var(--accent-cyan)', blob: 'var(--accent-green)' },
  neon: { from: 'var(--accent-pink)', to: 'var(--accent-cyan)', blob: 'var(--accent-amber)' },
  sunrise: { from: 'var(--accent-amber)', to: 'var(--accent-green)', blob: 'var(--accent-pink)' },
};
