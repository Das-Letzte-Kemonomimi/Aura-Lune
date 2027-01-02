import React from 'react';
import { cn } from '../../utils/cn';
import { Bookmark } from '../ui/icons';
import type { WaveformMarker } from './waveformMarkers';

const LOOP_CLASS = 'z-1 rounded-md bg-accent-cyan px-1 font-mono text-xxs leading-none font-bold text-ink hover:bg-lit-cyan';
const MARK_CLASS = 'w-4 justify-center text-lit-amber hover:text-fg';

const MARKER_CLASS: Record<WaveformMarker['kind'], string> = {
  loopA: LOOP_CLASS,
  loopB: LOOP_CLASS,
  resume: MARK_CLASS,
  bookmark: MARK_CLASS,
};

function MarkerFace({ marker }: { marker: WaveformMarker }) {
  switch (marker.kind) {
    case 'loopA':
    case 'loopB':
      return marker.label;
    case 'resume':
      return <Bookmark size={14} fill="currentColor" />;
    case 'bookmark':
      return <span className="size-2 rotate-45 rounded-xs border border-white bg-accent-amber" />;
  }
}

interface WaveformMarkerLaneProps {
  markers: readonly WaveformMarker[];
  durationMs: number;
  onJump: (marker: WaveformMarker) => void;
  onEdit?: (marker: WaveformMarker) => void;
}

/**
 * The strip above the wave with its loop points and bookmarks. It always covers the whole track, also
 * above the scrolling wave, and keeps its height when empty so nothing moves when a marker appears.
 */
export const WaveformMarkerLane: React.FC<WaveformMarkerLaneProps> = React.memo(({ markers, durationMs, onJump, onEdit }) => (
  <div className="relative mb-0.5 h-[1.4em] w-full text-xxs">
    {durationMs > 0 &&
      markers.map((marker) => (
        <button
          key={marker.id}
          type="button"
          data-stationary
          onClick={() => onJump(marker)}
          onDoubleClick={onEdit && (() => onEdit(marker))}
          aria-label={marker.label}
          title={marker.tooltip}
          className={cn('absolute inset-y-0 flex -translate-x-1/2 items-center', MARKER_CLASS[marker.kind])}
          style={{ left: `${Math.min(100, Math.max(0, (marker.positionMs / durationMs) * 100))}%` }}
        >
          <MarkerFace marker={marker} />
        </button>
      ))}
  </div>
));

WaveformMarkerLane.displayName = 'WaveformMarkerLane';
