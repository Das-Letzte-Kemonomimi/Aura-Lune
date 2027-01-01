import { useEffect, useRef } from 'react';
import { RangeSlider } from '../ui';
import { Volume1, Volume2, VolumeX } from '../ui/icons';
import { useShortcutBindings } from '../../hooks/useShortcutBindings';
import { useVolumeCurve } from '../../hooks/useVolumeCurve';
import { useLiveVolume } from '../../state/livePlayback';
import { cn } from '../../utils/cn';
import { matchAction } from '../../utils/shortcutBindings';
import {
  DEFAULT_VOLUME_POSITION,
  gainToPosition,
  positionToGain,
  stepVolumeGain,
  volumeIconFor,
  wheelVolumeStep,
} from '../../utils/volumeCurve';

interface VolumeSliderProps {
  /** Fallback linear gain (0..1); live drag/animation updates come from `livePlayback`. */
  gain: number;
  /** Receives the new linear gain; `immediate = true` commits to `App` state (pointer release / preset). */
  onGainChange: (gain: number, immediate?: boolean) => void;
  ariaLabel: string;
  title?: string;
  className?: string;
}

/**
 * The one volume slider (dock, player, mini player, big screen). It shows the POSITION on the
 * user's volume curve and sends GAIN. Wheel: ±2% (Shift 0.5%, Ctrl 5%). Double-click: 70%.
 */
export function VolumeSlider({ gain: gainProp, onGainChange, ariaLabel, title, className }: VolumeSliderProps) {
  const gain = useLiveVolume(gainProp);
  const [curve] = useVolumeCurve();
  const { bindings } = useShortcutBindings();
  const inputRef = useRef<HTMLInputElement>(null);
  // The wheel and pointer-up listeners read the latest values through this ref.
  const latestRef = useRef({ gain, curve, onGainChange });
  useEffect(() => {
    latestRef.current = { gain, curve, onGainChange };
  });

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    // Native listener: React's onWheel is passive, so it could not stop the page from scrolling.
    const onWheel = (e: WheelEvent) => {
      const delta = wheelVolumeStep(e.deltaY, e);
      if (!delta) return;
      e.preventDefault();
      const { gain: current, curve: activeCurve, onGainChange: send } = latestRef.current;
      send(stepVolumeGain(current, delta, activeCurve));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <RangeSlider
      ref={inputRef}
      aria-label={ariaLabel}
      min={0}
      max={1}
      step={0.001}
      value={gainToPosition(gain, curve)}
      onChange={(position) => onGainChange(positionToGain(position, curve))}
      onDoubleClick={() => onGainChange(positionToGain(DEFAULT_VOLUME_POSITION, curve), true)}
      onPointerUp={(e) => {
        e.currentTarget.blur();
        onGainChange(latestRef.current.gain, true);
      }}
      onKeyDown={(e) => {
        // Hand every key that has a global shortcut (arrows, Space, M, …) back to the shortcuts.
        if (matchAction(e.nativeEvent, bindings)) e.currentTarget.blur();
      }}
      title={title}
      className={cn('range-brand', className)}
    />
  );
}

interface VolumeIconProps {
  /** Fallback linear gain (0..1); the icon follows live `livePlayback` volume updates. */
  gain: number;
  size?: number;
  className?: string;
}

/** Speaker icon with 1 or 2 waves by slider position, crossed out when muted. */
export function VolumeIcon({ gain: gainProp, size, className }: VolumeIconProps) {
  const gain = useLiveVolume(gainProp);
  const [curve] = useVolumeCurve();
  const level = volumeIconFor(gainToPosition(gain, curve));
  const Icon = level === 'mute' ? VolumeX : level === 'low' ? Volume1 : Volume2;
  return <Icon size={size} className={className} data-volume-level={level} />;
}
