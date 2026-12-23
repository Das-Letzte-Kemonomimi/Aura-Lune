import { cn } from '../../utils/cn';

/** Row heights of the track tables; the queue positions its rows by the same values in px. */
export const trackTableRowHeight = { normal: 'min-h-11', compact: 'min-h-8' } as const;

/** Surface of a track table row: no border, only a fill for hover, selected and playing. */
export function trackTableRowSurface(current: boolean, selected: boolean): string {
  return cn(
    'rounded-lg transition-colors duration-150',
    selected ? 'bg-accent-purple/25' : current ? 'bg-accent-pink/10' : 'hover:bg-white/5',
  );
}
