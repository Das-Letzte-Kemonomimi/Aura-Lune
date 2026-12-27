import React, { useState, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { setSetting } from '../api/settings';
import { useStableCallback } from './useStableCallback';
import type { PlaybackStatus } from '../types/player';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { CROSSFADE_DEFAULT_MS, clampCrossfadeMs } from '../utils/crossfade';

export interface UseAudioMasteringEffectsOptions {
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useAudioMasteringEffects({
  showMessage,
  loc,
}: UseAudioMasteringEffectsOptions) {
  const [crossfadeDuration, setCrossfadeDuration] = useState<number>(CROSSFADE_DEFAULT_MS);
  // Slider drags fire many changes; chaining the writes keeps the engine and the database on the last value.
  const crossfadeWriteChain = useRef<Promise<unknown>>(Promise.resolve());
  const [bassBoost, setBassBoost] = useState<number>(0);
  const lastBassBoostRef = useRef<number>(6.0);
  const [stereoWidenerActive, setStereoWidenerActive] = useState<boolean>(false);
  const [stereoWidenerAmount, setStereoWidenerAmount] = useState<number>(0.15);
  const [limiterEnabled, setLimiterEnabled] = useState<boolean>(true);

  const handleCrossfadeDurationChange = useStableCallback(async (ms: number) => {
    const clamped = clampCrossfadeMs(ms);
    setCrossfadeDuration(clamped);
    const write = crossfadeWriteChain.current.then(async () => {
      let applied = true;
      try {
        await invoke('set_crossfade_duration', { durationMs: clamped });
      } catch (e: unknown) {
        console.warn('Failed to apply crossfade_duration:', errorMessage(e));
        applied = false;
      }
      try {
        await setSetting('crossfade_duration', clamped.toString());
      } catch (e: unknown) {
        console.warn('Failed to save crossfade_duration:', errorMessage(e));
      }
      return applied;
    });
    crossfadeWriteChain.current = write;
    return write;
  });

  /** Sets and saves the limiter without a message. Rejects when that fails. */
  const applyLimiter = useStableCallback(async (enabled: boolean) => {
    await invoke('set_limiter_enabled', { enabled });
    // Only now: the switch must never claim protection that the engine refused.
    setLimiterEnabled(enabled);
    await setSetting('limiter_enabled', enabled ? 'true' : 'false');
  });

  const handleToggleLimiter = useStableCallback(async (enabled: boolean) => {
    try {
      await applyLimiter(enabled);
      showMessage(
        enabled
          ? loc.notifications.limiterOn
          : loc.notifications.limiterOff
      );
      return true;
    } catch (e: unknown) {
      console.warn('Failed to toggle the limiter:', errorMessage(e));
      return false;
    }
  });

  const handleBassBoostChange = useStableCallback(async (boostDb: number) => {
    const clamped = Math.max(0, Math.min(12, boostDb));
    setBassBoost(clamped);
    if (clamped > 0) {
      lastBassBoostRef.current = clamped;
    }
    try {
      await setSetting('bass_boost', clamped.toString());
      // Bass Boost is its own engine stage: it must never write into the graphic EQ bands.
      await invoke('set_bass_boost', { boostDb: clamped });
      if (clamped > 0 && !limiterEnabled) {
        await handleToggleLimiter(true);
      }
      showMessage(
        clamped > 0
          ? fmt(loc.notifications.bassBoostOn, clamped.toFixed(1))
          : loc.notifications.bassBoostOff
      );
      return true;
    } catch (e: unknown) {
      console.warn('Failed to set Bass Boost:', errorMessage(e));
      return false;
    }
  });

  /** Sets and saves the stereo widener without a message. Rejects when that fails. */
  const applyStereoWidener = useStableCallback(async (active: boolean, amount?: number) => {
    await invoke('set_stereo_widener', { active, amount: amount ?? stereoWidenerAmount });
    setStereoWidenerActive(active);
    if (amount !== undefined) {
      setStereoWidenerAmount(amount);
      await setSetting('stereo_widener_amount', amount.toString());
    }
    await setSetting('stereo_widener_active', active ? 'true' : 'false');
  });

  const handleToggleStereoWidener = useStableCallback(async (active: boolean) => {
    try {
      await applyStereoWidener(active);
      showMessage(
        active
          ? fmt(loc.notifications.stereoWidenerOn, Math.round(stereoWidenerAmount * 100).toString())
          : loc.notifications.stereoWidenerOff
      );
      return true;
    } catch (e: unknown) {
      console.warn('Failed to toggle the stereo widener:', errorMessage(e));
      return false;
    }
  });

  const handleStereoWidenerAmountChange = useStableCallback(async (amt: number) => {
    const clamped = Math.max(0, Math.min(1, amt));
    setStereoWidenerAmount(clamped);
    try {
      await invoke('set_stereo_widener', { active: true, amount: clamped });
      setStereoWidenerActive(true);
      await setSetting('stereo_widener_amount', clamped.toString());
      await setSetting('stereo_widener_active', 'true');
    } catch (e: unknown) {
      console.warn('Failed to set the stereo widener:', errorMessage(e));
    }
  });

  return {
    crossfadeDuration,
    setCrossfadeDuration,
    bassBoost,
    setBassBoost,
    lastBassBoostRef,
    stereoWidenerActive,
    setStereoWidenerActive,
    stereoWidenerAmount,
    setStereoWidenerAmount,
    limiterEnabled,
    setLimiterEnabled,
    handleCrossfadeDurationChange,
    handleBassBoostChange,
    handleToggleStereoWidener,
    handleStereoWidenerAmountChange,
    handleToggleLimiter,
    applyLimiter,
    applyStereoWidener,
  };
}
