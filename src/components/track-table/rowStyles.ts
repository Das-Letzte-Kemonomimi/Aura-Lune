import type { TrackRecord } from '../../types/library';
import { cn } from '../../utils/cn';
import { formatBytes } from '../../utils/fileSizeFormat';
import { formatAlbumDuration } from '../../utils/timeFormat';
import { growRowHeight } from '../../utils/typography';

/** Row heights (px) of the track tables at the default font size. */
export const TRACK_ROW_HEIGHT_PX = { normal: 44, compact: 32 } as const;
/** Gap (px) between two rows. */
export const TRACK_ROW_GAP_PX = 2;

/** Row height (px) at the current font size: compact rows hold one line of text, normal rows two. */
export function trackTableRowHeightPx(compact: boolean, fontDelta: number): number {
  return compact ? growRowHeight(TRACK_ROW_HEIGHT_PX.compact, fontDelta, 1) : growRowHeight(TRACK_ROW_HEIGHT_PX.normal, fontDelta, 2);
}

/** Length and size of these songs together, e.g. "1 h 12 min, 412 MB". */
export function sumTracks(tracks: readonly TrackRecord[]): string {
  const sum = (field: 'duration_ms' | 'file_size') => tracks.reduce((total, track) => total + track[field], 0);
  return [formatAlbumDuration(sum('duration_ms')), formatBytes(sum('file_size'))].filter(Boolean).join(', ');
}

/** Surface of a track table row: no border, only a fill for hover, selected and playing. */
export function trackTableRowSurface(current: boolean, selected: boolean): string {
  return cn(
    'rounded-lg transition-colors duration-150',
    selected ? 'bg-accent-purple/25' : current ? 'bg-accent-pink/10' : 'hover:bg-white/5',
  );
}
