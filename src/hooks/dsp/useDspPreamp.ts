import { useEffect, useRef, useState } from 'react';
import { errorMessage, invoke, logFailure } from '../../api/ipc';
import { restoreSetting, saveSetting } from '../../api/settings';
import { autoPreampDb, clampPreampDb, parseFiniteSetting } from '../../utils/preamp';
import type { UseDspManagerOptions } from '../useDspManager';
import { useStableCallback } from '../useStableCallback';

/** The always-on preamp, the graphic EQ's Auto preamp and the clip indicator. */
export function useDspPreamp({ status, setStatus }: Pick<UseDspManagerOptions, 'status' | 'setStatus'>) {
  const [preampDb, setPreampDb] = useState<number>(0);
  const [preampAuto, setPreampAuto] = useState<boolean>(false);
  // The preamp a device's sound profile came with, and the bands it came with.
  const [profilePreamp, setProfilePreamp] = useState<{ bands: string; db: number } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    void restoreSetting('preamp_db', (val) => {
      const db = clampPreampDb(parseFiniteSetting(val, 0));
      setPreampDb(db);
      if (db !== 0) invoke('set_preamp', { preampDb: db }).catch(logFailure('Failed to apply preamp_db'));
    });
    void restoreSetting('preamp_auto', (val) => setPreampAuto(val === 'true'));
    return () => clearTimeout(saveTimerRef.current);
  }, []);

  const handlePreampChange = useStableCallback(async (db: number) => {
    const next = clampPreampDb(db);
    setPreampDb(next);
    let applied = true;
    try {
      await invoke('set_preamp', { preampDb: next });
    } catch (e: unknown) {
      console.warn('Failed to set the preamp:', errorMessage(e));
      applied = false;
    }
    // Slider drags send many values: save only the last one.
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => void saveSetting('preamp_db', String(next)), 250);
    return applied;
  });

  // The clip LED latches in the engine; clicking it clears the latch.
  const handleResetClipIndicator = useStableCallback(() =>
    invoke('reset_clip_indicator')
      .then(() => setStatus((prev) => (prev.clip_detected ? { ...prev, clip_detected: false } : prev)))
      .catch(logFailure('Failed to reset the clip indicator')),
  );

  const handleTogglePreampAuto = useStableCallback(async () => {
    const next = !preampAuto;
    setPreampAuto(next);
    setProfilePreamp(null);
    void saveSetting('preamp_auto', String(next));
    // Turning Auto off drops its cut; while on, the effect below keeps it in step with the bands.
    if (!next) {
      await invoke('set_equalizer_preamp', { preampDb: 0 }).catch(logFailure('Failed to reset the EQ preamp'));
    }
  });

  // A loaded device profile keeps its own preamp until one of its bands is changed. The bands and
  // the profile arrive separately, in either order.
  const bands = status.equalizer_bands ?? [];
  const autoPreampValue = profilePreamp?.bands === bands.join() ? profilePreamp.db : autoPreampDb(bands);
  // Only while Auto is on: otherwise a band change would overwrite an AutoEQ profile's preamp.
  useEffect(() => {
    if (!preampAuto || !status.equalizer_enabled) return;
    invoke('set_equalizer_preamp', { preampDb: autoPreampValue }).catch(logFailure('Failed to apply the Auto preamp'));
  }, [preampAuto, status.equalizer_enabled, autoPreampValue]);

  return {
    preampDb,
    preampAuto,
    autoPreampValue,
    setProfilePreamp,
    handlePreampChange,
    handleTogglePreampAuto,
    handleResetClipIndicator,
  };
}
