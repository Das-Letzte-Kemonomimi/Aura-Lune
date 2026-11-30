import type { TrackRecord } from '../../types/library';
import { isHiRes } from '../library/sections/trackModel';

export interface FormatShare {
  format: string;
  count: number;
  percent: number;
}

export interface LibraryComposition {
  totalTracks: number;
  /** Tracks per file format, largest first. */
  formatBreakdown: FormatShare[];
  hiResCount: number;
}

/** What the library is made of (formats, hi-res files). Listening figures come from the recap, not from here. */
export function computeLibraryComposition(tracks: TrackRecord[]): LibraryComposition {
  const totalTracks = tracks.length;
  const formatMap = new Map<string, number>();
  for (const t of tracks) {
    const format = (t.format || 'OTHER').toUpperCase();
    formatMap.set(format, (formatMap.get(format) ?? 0) + 1);
  }
  const formatBreakdown = Array.from(formatMap, ([format, count]) => ({
    format,
    count,
    percent: totalTracks > 0 ? Math.round((count / totalTracks) * 100) : 0,
  })).sort((a, b) => b.count - a.count || a.format.localeCompare(b.format));

  return { totalTracks, formatBreakdown, hiResCount: tracks.filter(isHiRes).length };
}
