import { useCallback } from 'react';
import { fmt } from '../utils/fmt';
import { formatVolume, type FormatVolumeOptions, type VolumeCurve } from '../utils/volumeCurve';
import type { Messenger } from './useAttempt';
import { parseOneOf, usePersistedState } from './usePersistedState';
import { useStableCallback } from './useStableCallback';
import { useVolumeCurve } from './useVolumeCurve';

export type VolumeUnit = 'percent' | 'db';

export function useVolumeUnit({ loc, showMessage }: Messenger) {
  const [volumeUnit, setVolumeUnit] = usePersistedState<VolumeUnit>('auralune_volume_unit', 'percent', {
    parse: parseOneOf(['percent', 'db'] as const),
  });
  const [volumeCurve, setVolumeCurve] = useVolumeCurve();

  const handleSetVolumeUnit = useStableCallback((unit: VolumeUnit) => {
    setVolumeUnit(unit);
    const { volumeUnitChanged, volumeUnitDb, volumeUnitPercent } = loc.notifications;
    showMessage(fmt(volumeUnitChanged, unit === 'db' ? volumeUnitDb : volumeUnitPercent));
  });
  const handleToggleVolumeUnit = useStableCallback(() => {
    handleSetVolumeUnit(volumeUnit === 'percent' ? 'db' : 'percent');
  });

  // The playback status holds linear gain, so switching the curve only moves the slider
  // thumb: loudness stays exactly the same and nothing is sent to the engine.
  const handleSetVolumeCurve = useStableCallback((curve: VolumeCurve) => {
    setVolumeCurve(curve);
    const { volumeCurveDbLinear, volumeCurveCubic } = loc.settings;
    const name = curve === 'db-linear' ? volumeCurveDbLinear : volumeCurveCubic;
    showMessage(fmt(loc.notifications.volumeCurveChanged, name));
  });

  /** `%` = slider position on the active curve, dB = real gain. */
  const formatVolumeValue = useCallback(
    (gain: number, unit: VolumeUnit = volumeUnit, options?: FormatVolumeOptions): string =>
      formatVolume(gain, unit, volumeCurve, options),
    [volumeCurve, volumeUnit],
  );

  return {
    volumeUnit,
    handleSetVolumeUnit,
    handleToggleVolumeUnit,
    volumeCurve,
    handleSetVolumeCurve,
    formatVolumeValue,
  };
}
