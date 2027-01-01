import { useEffect, useRef, useState } from 'react';
import { errorMessage, invoke, logFailure } from '../api/ipc';
import { getSetting, restoreSetting, saveSetting, setSetting } from '../api/settings';
import { CROSSFADE_DEFAULT_MS, clampCrossfadeMs, parseCrossfadeSetting } from '../utils/crossfade';
import { fmt } from '../utils/fmt';
import { parseFiniteSetting } from '../utils/preamp';
import type { Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

const DEFAULT_WIDENER_AMOUNT = 0.15;

/** Runs a change of the sound; a failure is only logged. Answers whether it worked. */
async function tryChange(what: string, change: () => Promise<unknown>): Promise<boolean> {
  try {
    await change();
    return true;
  } catch (e: unknown) {
    console.warn(`${what}:`, errorMessage(e));
    return false;
  }
}

/** Crossfade, bass boost, stereo widener and limiter: restored at start-up, saved with each change. */
export function useAudioMasteringEffects({ showMessage, loc }: Messenger) {
  const [crossfadeDuration, setCrossfadeDuration] = useState<number>(CROSSFADE_DEFAULT_MS);
  // Slider drags fire many changes; chaining the writes keeps the engine and the database on the last value.
  const crossfadeWriteChain = useRef<Promise<unknown>>(Promise.resolve());
  const [bassBoost, setBassBoost] = useState<number>(0);
  /** What the switch turns Bass Boost back on to. */
  const lastBassBoostRef = useRef<number>(6.0);
  const showBassBoost = useStableCallback((boostDb: number) => {
    setBassBoost(boostDb);
    if (boostDb > 0) lastBassBoostRef.current = boostDb;
  });
  const [stereoWidenerActive, setStereoWidenerActive] = useState<boolean>(false);
  const [stereoWidenerAmount, setStereoWidenerAmount] = useState<number>(DEFAULT_WIDENER_AMOUNT);
  const [limiterEnabled, setLimiterEnabled] = useState<boolean>(true);

  useEffect(() => {
    void restoreSetting('crossfade_duration', (val) => {
      const durationMs = parseCrossfadeSetting(val);
      setCrossfadeDuration(durationMs);
      invoke('set_crossfade_duration', { durationMs }).catch(logFailure('Failed to apply crossfade_duration'));
    });
    void restoreSetting('bass_boost', (val) => {
      if (val === null) return;
      const boostDb = parseFiniteSetting(val, 0);
      showBassBoost(boostDb);
      invoke('set_bass_boost', { boostDb }).catch(logFailure('Failed to apply bass_boost'));
    });
    void restoreSetting('stereo_widener_active', async (val) => {
      const active = val === 'true';
      const amount = parseFiniteSetting(await getSetting('stereo_widener_amount'), DEFAULT_WIDENER_AMOUNT);
      setStereoWidenerActive(active);
      setStereoWidenerAmount(amount);
      invoke('set_stereo_widener', { active, amount }).catch(logFailure('Failed to apply the stereo widener'));
    });
    void restoreSetting('limiter_enabled', (val) => {
      const enabled = val !== 'false';
      setLimiterEnabled(enabled);
      invoke('set_limiter_enabled', { enabled }).catch(logFailure('Failed to apply limiter_enabled'));
    });
  }, [showBassBoost]);

  const handleCrossfadeDurationChange = useStableCallback((ms: number) => {
    const durationMs = clampCrossfadeMs(ms);
    setCrossfadeDuration(durationMs);
    const write = crossfadeWriteChain.current.then(async () => {
      const isApplied = await tryChange('Failed to apply crossfade_duration', () =>
        invoke('set_crossfade_duration', { durationMs }),
      );
      await saveSetting('crossfade_duration', String(durationMs));
      return isApplied;
    });
    crossfadeWriteChain.current = write;
    return write;
  });

  /** Sets and saves the limiter without a message. Rejects when that fails. */
  const applyLimiter = useStableCallback(async (enabled: boolean) => {
    await invoke('set_limiter_enabled', { enabled });
    // Only now: the switch must never claim protection that the engine refused.
    setLimiterEnabled(enabled);
    await setSetting('limiter_enabled', String(enabled));
  });

  const handleToggleLimiter = useStableCallback((enabled: boolean) =>
    tryChange('Failed to toggle the limiter', async () => {
      await applyLimiter(enabled);
      showMessage(enabled ? loc.notifications.limiterOn : loc.notifications.limiterOff);
    }),
  );

  const handleBassBoostChange = useStableCallback((requestedDb: number) => {
    const boostDb = Math.max(0, Math.min(12, requestedDb));
    showBassBoost(boostDb);
    return tryChange('Failed to set Bass Boost', async () => {
      await setSetting('bass_boost', String(boostDb));
      // Bass Boost is its own engine stage: it must never write into the graphic EQ bands.
      await invoke('set_bass_boost', { boostDb });
      if (boostDb > 0 && !limiterEnabled) await handleToggleLimiter(true);
      showMessage(boostDb > 0 ? fmt(loc.notifications.bassBoostOn, boostDb.toFixed(1)) : loc.notifications.bassBoostOff);
    });
  });

  /** Sets and saves the stereo widener without a message. Rejects when that fails. */
  const applyStereoWidener = useStableCallback(async (active: boolean, amount?: number) => {
    // Before the answer: during a drag it belongs to an older place of the slider.
    if (amount !== undefined) setStereoWidenerAmount(amount);
    await invoke('set_stereo_widener', { active, amount: amount ?? stereoWidenerAmount });
    setStereoWidenerActive(active);
    if (amount !== undefined) {
      await setSetting('stereo_widener_amount', String(amount));
    }
    await setSetting('stereo_widener_active', String(active));
  });

  const handleToggleStereoWidener = useStableCallback((active: boolean) =>
    tryChange('Failed to toggle the stereo widener', async () => {
      await applyStereoWidener(active);
      const percent = String(Math.round(stereoWidenerAmount * 100));
      showMessage(active ? fmt(loc.notifications.stereoWidenerOn, percent) : loc.notifications.stereoWidenerOff);
    }),
  );

  const handleStereoWidenerAmountChange = useStableCallback((requested: number) => {
    const amount = Math.max(0, Math.min(1, requested));
    return tryChange('Failed to set the stereo widener', () => applyStereoWidener(true, amount));
  });

  return {
    crossfadeDuration,
    bassBoost,
    lastBassBoostRef,
    stereoWidenerActive,
    stereoWidenerAmount,
    limiterEnabled,
    handleCrossfadeDurationChange,
    handleBassBoostChange,
    handleToggleStereoWidener,
    handleStereoWidenerAmountChange,
    handleToggleLimiter,
    applyLimiter,
    applyStereoWidener,
  };
}
