import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { getSetting, setSetting } from '../../api/settings';
import { autoPreampDb, clampPreampDb, parseFiniteSetting } from '../../utils/preamp';
import type { UseDspManagerOptions } from '../useDspManager';

/** The always-on preamp, the graphic EQ's Auto preamp and the clip indicator. */
export function useDspPreamp({ status, setStatus }: Pick<UseDspManagerOptions, 'status' | 'setStatus'>) {
  const [preampDb, setPreampDb] = useState<number>(0);
  const [preampAuto, setPreampAuto] = useState<boolean>(false);
  // The preamp a device's sound profile came with, and the bands it came with.
  const [profilePreamp, setProfilePreamp] = useState<{ bands: string; db: number } | null>(null);
  const preampSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // The engine value is re-applied by useAppBootstrap; this only restores the controls.
    getSetting('preamp_db')
      .then((val) => setPreampDb(clampPreampDb(parseFiniteSetting(val, 0))))
      .catch((e: unknown) => console.warn('Failed to read preamp_db:', errorMessage(e)));

    getSetting('preamp_auto')
      .then((val) => setPreampAuto(val === 'true'))
      .catch((e: unknown) => console.warn('Failed to read preamp_auto:', errorMessage(e)));
  }, []);

  useEffect(
    () => () => {
      if (preampSaveTimeoutRef.current) clearTimeout(preampSaveTimeoutRef.current);
    },
    [],
  );

  // Preamp Handlers
  const handlePreampChange = useCallback(async (db: number) => {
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
    if (preampSaveTimeoutRef.current) clearTimeout(preampSaveTimeoutRef.current);
    preampSaveTimeoutRef.current = setTimeout(() => {
      setSetting('preamp_db', String(next)).catch((e: unknown) =>
        console.warn('Failed to save preamp_db:', errorMessage(e))
      );
    }, 250);
    return applied;
  }, []);

  // The clip LED latches in the engine; clicking it clears the latch.
  const handleResetClipIndicator = useCallback(async () => {
    try {
      await invoke('reset_clip_indicator');
      setStatus((prev) => (prev.clip_detected ? { ...prev, clip_detected: false } : prev));
    } catch (e: unknown) {
      console.warn('Failed to reset the clip indicator:', errorMessage(e));
    }
  }, [setStatus]);

  const handleTogglePreampAuto = useCallback(async () => {
    const next = !preampAuto;
    setPreampAuto(next);
    setProfilePreamp(null);
    setSetting('preamp_auto', next ? 'true' : 'false').catch((e: unknown) =>
      console.warn('Failed to save preamp_auto:', errorMessage(e))
    );
    // Turning Auto off drops its cut; while on, the effect below keeps it in step with the bands.
    if (!next) {
      await invoke('set_equalizer_preamp', { preampDb: 0 }).catch((e: unknown) =>
        console.warn('Failed to reset the EQ preamp:', errorMessage(e))
      );
    }
  }, [preampAuto]);

  // A loaded device profile keeps its own preamp until one of its bands is changed. The bands and
  // the profile arrive separately, in either order.
  const bands = status.equalizer_bands ?? [];
  const autoPreampValue = profilePreamp?.bands === bands.join() ? profilePreamp.db : autoPreampDb(bands);
  // Only while Auto is on: otherwise a band change would overwrite an AutoEQ profile's preamp.
  useEffect(() => {
    if (!preampAuto || !status.equalizer_enabled) return;
    invoke('set_equalizer_preamp', { preampDb: autoPreampValue }).catch((e: unknown) =>
      console.warn('Failed to apply the Auto preamp:', errorMessage(e))
    );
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
