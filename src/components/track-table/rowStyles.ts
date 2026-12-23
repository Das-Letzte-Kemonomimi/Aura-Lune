import { cn } from '../../utils/cn';
import { growRowHeight } from '../../utils/typography';

/** Row heights of the track tables. Lists that render only their visible rows use the same values in px. */
export const trackTableRowHeight = { normal: 'min-h-11', compact: 'min-h-8' } as const;

/** Same heights in px, at the default font size. */
export const TRACK_ROW_HEIGHT_PX = { normal: 44, compact: 32 } as const;
/** Gap (px) between two rows. */
export const TRACK_ROW_GAP_PX = 2;

/** Row height (px) at the current font size: compact rows hold one line of text, normal rows two. */
export function trackTableRowHeightPx(compact: boolean, fontDelta: number): number {
  return compact ? growRowHeight(TRACK_ROW_HEIGHT_PX.compact, fontDelta, 1) : growRowHeight(TRACK_ROW_HEIGHT_PX.normal, fontDelta, 2);
}

/** Surface of a track table row: no border, only a fill for hover, selected and playing. */
export function trackTableRowSurface(current: boolean, selected: boolean): string {
  return cn(
    'rounded-lg transition-colors duration-150',
    selected ? 'bg-accent-purple/25' : current ? 'bg-accent-pink/10' : 'hover:bg-white/5',
  );
}
