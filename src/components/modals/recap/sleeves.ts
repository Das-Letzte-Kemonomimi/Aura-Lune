import type { SlideId } from './recapStoryModel';

/**
 * A flat two-colour poster, like a record sleeve. Both colours take only the hue and strength of a
 * live theme accent; the lightness is fixed, so the text stays readable in every theme.
 */
export interface Sleeve {
  paper: string;
  ink: string;
}

type Accent = '--accent-pink' | '--accent-purple' | '--accent-cyan' | '--accent-green' | '--accent-amber';

const deep = (accent: Accent): Sleeve => ({
  paper: `oklch(from var(${accent}) 0.42 c h)`,
  ink: `oklch(from var(${accent}) 0.97 0.02 h)`,
});

const bright = (accent: Accent): Sleeve => ({
  paper: `oklch(from var(${accent}) 0.82 c h)`,
  ink: `oklch(from var(${accent}) 0.22 0.05 h)`,
});

/** Each subject has one hue: its #1 on a deep sleeve, the rest of the list on the bright reverse. */
export const SLIDE_SLEEVES: Record<SlideId, Sleeve> = {
  intro: deep('--accent-purple'),
  minutes: bright('--accent-amber'),
  top_artist: deep('--accent-pink'),
  more_artists: bright('--accent-pink'),
  top_track: deep('--accent-cyan'),
  more_tracks: bright('--accent-cyan'),
  genre: deep('--accent-green'),
  rhythm: bright('--accent-purple'),
  summary: deep('--accent-purple'),
};

/** The share card stands out from the summary slide it lies on. */
export const SHARE_CARD_SLEEVE: Sleeve = bright('--accent-amber');
