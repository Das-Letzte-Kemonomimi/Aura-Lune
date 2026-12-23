import type { Translations } from '../../i18n';
import type { TrackBookmarkDto } from '../../types/player';
import { fmt } from '../../utils/fmt';
import { formatTimeMs } from '../../utils/timeFormat';

/** A point of the track the listener can jump to from the waveform. */
export interface WaveformMarker {
  /** Unique on the wave, also as a React key. */
  id: string;
  kind: 'loopA' | 'loopB' | 'resume' | 'bookmark';
  positionMs: number;
  /** Name read by screen readers. */
  label: string;
  tooltip: string;
}

interface MarkerSources {
  loc: Translations;
  loopPointA: number | null;
  loopPointB: number | null;
  /** Where the listener left off. */
  currentBookmark: number | null;
  bookmarks: readonly TrackBookmarkDto[];
  /** Whether a double click on A or B opens the loop editor. */
  canEditLoop: boolean;
}

/** The markers of a track: loop points, the resume point and the named bookmarks. */
export function waveformMarkers({ loc, loopPointA, loopPointB, currentBookmark, bookmarks, canEditLoop }: MarkerSources): WaveformMarker[] {
  const { player } = loc;
  const markers: WaveformMarker[] = [];
  const loopPoint = (kind: 'loopA' | 'loopB', label: string, positionMs: number | null, edit: string, jump: string) => {
    if (positionMs === null) return;
    const time = formatTimeMs(positionMs);
    markers.push({ id: kind, kind, positionMs, label, tooltip: canEditLoop ? fmt(edit, time, String(positionMs)) : fmt(jump, time) });
  };
  loopPoint('loopA', 'A', loopPointA, player.pointATooltip, player.jumpToPointAMsg);
  loopPoint('loopB', 'B', loopPointB, player.pointBTooltip, player.jumpToPointBMsg);
  if (currentBookmark !== null) {
    const tooltip = fmt(player.bookmarkJump, formatTimeMs(currentBookmark));
    markers.push({ id: 'resume', kind: 'resume', positionMs: currentBookmark, label: tooltip, tooltip });
  }
  for (const { id, name, position_ms: positionMs } of bookmarks) {
    const label = `${name} ${formatTimeMs(positionMs)}`;
    markers.push({ id: `bookmark-${id}`, kind: 'bookmark', positionMs, label, tooltip: `${label} (${player.clickToJump})` });
  }
  return markers;
}
