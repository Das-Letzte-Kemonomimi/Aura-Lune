import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../../utils/cn';
import { usePresence } from '../../hooks/usePresence';
import { useVolumeCurve } from '../../hooks/useVolumeCurve';
import { useLiveVolume } from '../../state/livePlayback';
import { isVolumeOsdSilenced } from '../../state/volumeOsdSilence';
import { formatVolume, gainToPosition } from '../../utils/volumeCurve';
import { ProgressBar } from '../ui';
import { VolumeIcon } from './VolumeSlider';

export type VolumeOsdPosition = 'center' | 'top-right' | 'top-left' | 'bottom-center' | 'bottom-right' | 'bottom-left' | 'off';

/** Default spot: horizontally centred, just above the dock (`--dock-height`) so it clears the tempo controls. */
export const DEFAULT_VOLUME_OSD_POSITION: VolumeOsdPosition = 'bottom-center';

/** How long the OSD stays after the last volume change. */
export const VOLUME_OSD_HIDE_MS = 1200;

interface VolumeOsdProps {
  /** Linear gain (0..1), as in `PlaybackStatus.volume`. */
  volume: number;
  position: VolumeOsdPosition;
  unit?: 'percent' | 'db';
}

/** Screen position of the OSD (`left-1/2 -translate-x-1/2` centres horizontally). The bottom spots clear the dock (`--dock-height`). */
const OSD_POSITIONS: Record<Exclude<VolumeOsdPosition, 'off'>, string> = {
  center: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
  'top-right': 'top-8 right-8',
  'top-left': 'top-8 left-8',
  'bottom-center': 'bottom-above-dock-11 left-1/2 -translate-x-1/2',
  'bottom-right': 'bottom-above-dock-11 right-8',
  'bottom-left': 'bottom-above-dock-11 left-8',
};

export const VolumeOsd: React.FC<VolumeOsdProps> = ({ volume: volumeProp, position, unit = 'percent' }) => {
  const volume = useLiveVolume(volumeProp);
  const [visible, setVisible] = useState(false);
  const [curve] = useVolumeCurve();
  const presence = usePresence(visible && position !== 'off');
  const isFirstMount = useRef(true);

  // The bar and the percentage follow the slider position, the dB readout the real gain.
  const percentage = Math.round(gainToPosition(volume, curve) * 100);

  useEffect(() => {
    // Do not show on initialisation
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }

    // Programmatic changes (sleep-timer fade) are announced and stay silent.
    const show = position !== 'off' && !isVolumeOsdSilenced(volume);
    queueMicrotask(() => setVisible(show));
    if (!show) return;
    const timer = window.setTimeout(() => setVisible(false), VOLUME_OSD_HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [volume, position]);

  if (!presence || position === 'off') return null;

  return (
    <div
      role="status"
      className={cn(
        'pointer-events-none fixed z-130 flex min-w-45 flex-col items-center gap-3 rounded-2xl border border-line-accent bg-ink/85 px-6 py-4 shadow-modal',
        presence === 'leaving' ? 'animate-fade-out' : 'motion-safe:animate-fade-in-scale',
        OSD_POSITIONS[position],
      )}
    >
      <div className="flex items-center gap-2.5">
        <VolumeIcon gain={volume} size={26} className="text-fg" />
        <div className="flex items-baseline gap-1.5">
          <span className="font-mono text-2xl font-extrabold tracking-tight text-fg tabular-nums">
            {formatVolume(volume, unit, curve)}
          </span>
          {unit === 'db' && (
            <span className="font-mono text-ui font-semibold text-fg-muted tabular-nums">({percentage}%)</span>
          )}
        </div>
      </div>

      <ProgressBar value={percentage} tone="pink" className="w-35" />
    </div>
  );
};
