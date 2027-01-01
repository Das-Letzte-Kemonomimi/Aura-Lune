/**
 * Accent tones shared by the tinted primitives. Each colour has one job, so a listener can learn it:
 *
 *   purple  where you are: the selected page, tab, chip or option
 *   pink    the music: artist, progress, favourite, the playing row
 *   cyan    the signal: format, engine, active sound processing
 *   green   bit-perfect, success
 *   amber   marks and warnings: bookmarks, ratings, missing items
 *   red     destructive actions, errors
 *
 * An action has no colour of its own: use a `secondary` button. Pass a tone only when the colour
 * tells the listener something the label does not.
 *
 * Every class is written out in full: Tailwind
 * only generates classes it can find as literal strings, so `bg-accent-${tone}` would not work.
 *
 * The tint rules (see the `tailwind-v4` skill):
 *   info box / tinted button  `bg-X/15 border-X/35 text-accent-X`
 *   pressed chip / tab        `bg-X/20 border-X text-accent-X`; purple `bg-X/35 text-fg`
 *   badge                     `bg-X/20 text-accent-X`
 *   highlighted card          `border-X/45 bg-X/5`
 */
export type Tone = 'pink' | 'purple' | 'cyan' | 'green' | 'amber' | 'red';

/** A tone, or the untinted grey used by neutral badges and dots. */
export type ToneOrNeutral = Tone | 'neutral';

/** Tinted info box. */
export const calloutTones: Record<Tone, string> = {
  pink: 'border-accent-pink/35 bg-accent-pink/15',
  purple: 'border-accent-purple/35 bg-accent-purple/15',
  cyan: 'border-accent-cyan/35 bg-accent-cyan/15',
  green: 'border-accent-green/35 bg-accent-green/15',
  amber: 'border-accent-amber/35 bg-accent-amber/15',
  red: 'border-accent-red/35 bg-accent-red/15',
};

/** Tinted button: the info-box tint plus the accent text colour, stronger under the pointer. */
export const tintedTones: Record<Tone, string> = {
  pink: 'border-accent-pink/35 bg-accent-pink/15 text-accent-pink hover:bg-accent-pink/25',
  purple: 'border-accent-purple/35 bg-accent-purple/15 text-accent-purple hover:bg-accent-purple/25',
  cyan: 'border-accent-cyan/35 bg-accent-cyan/15 text-accent-cyan hover:bg-accent-cyan/25',
  green: 'border-accent-green/35 bg-accent-green/15 text-accent-green hover:bg-accent-green/25',
  amber: 'border-accent-amber/35 bg-accent-amber/15 text-accent-amber hover:bg-accent-amber/25',
  red: 'border-accent-red/35 bg-accent-red/15 text-accent-red hover:bg-accent-red/25',
};

/** Pressed chip, keyed off `aria-pressed` so the look always matches what screen readers hear. */
export const pressedTones: Record<Tone, string> = {
  pink: 'aria-pressed:border-accent-pink aria-pressed:bg-accent-pink/20 aria-pressed:text-accent-pink',
  purple: 'aria-pressed:border-accent-purple/60 aria-pressed:bg-accent-purple/35 aria-pressed:text-fg',
  cyan: 'aria-pressed:border-accent-cyan aria-pressed:bg-accent-cyan/20 aria-pressed:text-accent-cyan',
  green: 'aria-pressed:border-accent-green aria-pressed:bg-accent-green/20 aria-pressed:text-accent-green',
  amber: 'aria-pressed:border-accent-amber aria-pressed:bg-accent-amber/20 aria-pressed:text-accent-amber',
  red: 'aria-pressed:border-accent-red aria-pressed:bg-accent-red/20 aria-pressed:text-accent-red',
};

/** Text of the selected tab, keyed off `aria-selected`; its fill is the gliding marker (`markerTones`). */
export const selectedTones: Record<Tone, string> = {
  pink: 'aria-selected:text-accent-pink',
  purple: 'aria-selected:text-fg',
  cyan: 'aria-selected:text-accent-cyan',
  green: 'aria-selected:text-accent-green',
  amber: 'aria-selected:text-accent-amber',
  red: 'aria-selected:text-accent-red',
};

/** Fill behind the selected tab of a segmented control. */
export const markerTones: Record<Tone, string> = {
  pink: 'bg-accent-pink/20',
  purple: 'bg-accent-purple/35',
  cyan: 'bg-accent-cyan/20',
  green: 'bg-accent-green/20',
  amber: 'bg-accent-amber/20',
  red: 'bg-accent-red/20',
};

/** Badge / pill. */
export const badgeTones: Record<ToneOrNeutral, string> = {
  pink: 'bg-accent-pink/20 text-accent-pink',
  purple: 'bg-accent-purple/20 text-accent-purple',
  cyan: 'bg-accent-cyan/20 text-accent-cyan',
  green: 'bg-accent-green/20 text-accent-green',
  amber: 'bg-accent-amber/20 text-accent-amber',
  red: 'bg-accent-red/20 text-accent-red',
  neutral: 'bg-white/8 text-fg-secondary',
};

/**
 * Card whose feature is switched on: a soft outline and wash, quieter than an info box. The wash is
 * a flat gradient (a background image), so it layers over the card's own background colour; a
 * `bg-accent-*` colour would replace it in `cn()` and leave the card see-through.
 */
export const highlightTones: Record<Tone, string> = {
  pink: 'border-accent-pink/45 bg-linear-to-b from-accent-pink/5 to-accent-pink/5',
  purple: 'border-accent-purple/45 bg-linear-to-b from-accent-purple/5 to-accent-purple/5',
  cyan: 'border-accent-cyan/45 bg-linear-to-b from-accent-cyan/5 to-accent-cyan/5',
  green: 'border-accent-green/45 bg-linear-to-b from-accent-green/5 to-accent-green/5',
  amber: 'border-accent-amber/45 bg-linear-to-b from-accent-amber/5 to-accent-amber/5',
  red: 'border-accent-red/45 bg-linear-to-b from-accent-red/5 to-accent-red/5',
};

/** Icon tile next to a heading: the badge tint at the info-box strength. */
export const iconTileTones: Record<ToneOrNeutral, string> = {
  pink: 'bg-accent-pink/15 text-accent-pink',
  purple: 'bg-accent-purple/15 text-accent-purple',
  cyan: 'bg-accent-cyan/15 text-accent-cyan',
  green: 'bg-accent-green/15 text-accent-green',
  amber: 'bg-accent-amber/15 text-accent-amber',
  red: 'bg-accent-red/15 text-accent-red',
  neutral: 'bg-tint text-fg-secondary',
};

/** Plain accent text (icons, spinners, values). */
export const textTones: Record<ToneOrNeutral, string> = {
  pink: 'text-accent-pink',
  purple: 'text-accent-purple',
  cyan: 'text-accent-cyan',
  green: 'text-accent-green',
  amber: 'text-accent-amber',
  red: 'text-accent-red',
  neutral: 'text-fg-muted',
};

/** Solid fill (status dots, single-colour progress bars). */
export const solidTones: Record<ToneOrNeutral, string> = {
  pink: 'bg-accent-pink',
  purple: 'bg-accent-purple',
  cyan: 'bg-accent-cyan',
  green: 'bg-accent-green',
  amber: 'bg-accent-amber',
  red: 'bg-accent-red',
  neutral: 'bg-fg-muted',
};
