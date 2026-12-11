import { cn } from '../../utils/cn';

/** The one pink wash of the track that is playing or paused. */
const CURRENT = 'bg-linear-to-r from-accent-pink/20 to-transparent';

export const trackRowHeight = { normal: 'h-14', compact: 'h-11' } as const;

/** Surface of a stand-alone track row (library grid, search results). */
export function trackCardRow(current: boolean, className?: string) {
  return cn(
    'rounded-xl border transition-colors duration-150',
    current ? cn('border-accent-pink/60', CURRENT) : 'border-line bg-card hover:border-line-accent hover:bg-surface-hover',
    className,
  );
}

/** Surface of a `<tr>` in a track table (album, artist, playlist). */
export function trackTableRow(current: boolean) {
  return cn(
    'cursor-pointer border-b border-white/5 transition-colors duration-150',
    trackRowHeight.normal,
    current ? CURRENT : 'bg-card hover:bg-surface-hover',
  );
}

/** Surface of a row in a borderless track list (streaming search results). */
export function trackListRow(current: boolean, className?: string) {
  return cn('rounded-lg transition-colors duration-150', current ? CURRENT : 'hover:bg-surface-hover', className);
}
