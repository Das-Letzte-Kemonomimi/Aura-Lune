import React from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { DynamicsState } from '../types/dynamics';
import type { PlaybackStatus, ProcessingStage } from '../types/playback';
import type { ParametricEqStateDto } from '../utils/parametricEqMath';
import { applyDynamicsState, flushDynamicsSave } from '../utils/dynamicsPersistence';
import { savePeqState } from '../utils/peqPersistence';
import { isOutputConversion } from '../utils/bitPerfect';
import { useStableCallback } from './useStableCallback';
import type { useAudioMasteringEffects } from './useAudioMasteringEffects';
import type { useAudioSettings } from './useAudioSettings';
import type { useDspManager } from './useDspManager';

export interface UseBitPerfectResetOptions {
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
  dsp: Pick<
    ReturnType<typeof useDspManager>,
    | 'handleResetDsp'
    | 'handleEngineChange'
    | 'handleUpdateReverb'
    | 'handlePreampChange'
    | 'handleRestoreOriginalTrack'
  >;
  effects: Pick<
    ReturnType<typeof useAudioMasteringEffects>,
    | 'handleBassBoostChange'
    | 'handleToggleStereoWidener'
    | 'handleToggleLimiter'
    | 'handleCrossfadeDurationChange'
    | 'crossfadeDuration'
  >;
  audio: Pick<
    ReturnType<typeof useAudioSettings>,
    'handleSetReplayGain' | 'handleSetCrossfeed' | 'replaygainPreAmp' | 'crossfeedPreset'
  >;
}

/**
 * Switches processing stages off, each through the handler that owns it, so its control and saved
 * setting follow.
 *
 * - `handleTurnOffStage` switches off one stage. The time-stretching engine goes together with the
 *   tempo and pitch it applies.
 * - `handleResetBitPerfect` switches off everything the engine reports as changing the audio. The
 *   volume is left alone: jumping to full volume could hurt ears and speakers. Conversions for the
 *   output stay too.
 */
export function useBitPerfectReset({
  status,
  setStatus,
  showMessage,
  loc,
  dsp,
  effects,
  audio,
}: UseBitPerfectResetOptions) {
  /** Answers whether every stage could be switched off. Handlers report their own errors and answer `false`. */
  const switchOff = async (active: ReadonlySet<ProcessingStage>): Promise<boolean> => {
    const results: boolean[] = [];
    if (active.has('stem_mixer')) results.push(await dsp.handleRestoreOriginalTrack());
    if (active.has('dsp_engine') || active.has('pitch_tempo')) {
      results.push(await dsp.handleResetDsp());
      results.push(await dsp.handleEngineChange('Bypass'));
    }
    if (active.has('reverb')) results.push(await dsp.handleUpdateReverb(false));
    if (active.has('graphic_eq')) {
      await invoke('set_equalizer_enabled', { enabled: false });
      setStatus((prev) => ({ ...prev, equalizer_enabled: false }));
    }
    if (active.has('preamp')) results.push(await dsp.handlePreampChange(0));
    if (active.has('parametric_eq')) {
      const eqState = await invoke<ParametricEqStateDto>('get_parametric_eq_state');
      const disabled = { ...eqState, enabled: false };
      await invoke('set_parametric_eq_state', { eqState: disabled });
      await savePeqState(disabled);
    }
    if (active.has('bass_boost')) results.push(await effects.handleBassBoostChange(0));
    if (active.has('compressor') || active.has('saturator')) {
      const dynamics = await invoke<DynamicsState>('get_dynamics_state');
      await applyDynamicsState({
        ...dynamics,
        ...(active.has('compressor') && { compressor: { ...dynamics.compressor, enabled: false } }),
        ...(active.has('saturator') && { saturator: { ...dynamics.saturator, enabled: false } }),
      });
      await flushDynamicsSave();
    }
    if (active.has('stereo_widener')) results.push(await effects.handleToggleStereoWidener(false));
    if (active.has('crossfeed')) results.push(await audio.handleSetCrossfeed(false, audio.crossfeedPreset));
    if (active.has('replay_gain')) results.push(await audio.handleSetReplayGain('Off', audio.replaygainPreAmp));
    // After ReplayGain: its clipping protection can hold the limiter on.
    if (active.has('limiter')) results.push(await effects.handleToggleLimiter(false));
    if (active.has('crossfade')) results.push(await effects.handleCrossfadeDurationChange(0));
    return !results.includes(false);
  };

  const handleTurnOffStage = useStableCallback(async (stage: ProcessingStage) => {
    try {
      if (!(await switchOff(new Set([stage])))) {
        showMessage(`${loc.common.errorPrefix} ${loc.notifications.resetBitPerfectIncomplete}`, true);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  const handleResetBitPerfect = useStableCallback(async () => {
    const active = new Set<ProcessingStage>(status.processing_stages);
    // The engine only lists crossfade while two tracks overlap, so the setting decides.
    if (effects.crossfadeDuration > 0) active.add('crossfade');
    try {
      if (!(await switchOff(active))) {
        showMessage(`${loc.common.errorPrefix} ${loc.notifications.resetBitPerfectIncomplete}`, true);
        return;
      }
      // Not a failure, but the output keeps converting, so the path is still not bit-perfect.
      if ([...active].some(isOutputConversion)) {
        showMessage(loc.notifications.resetBitPerfectIncomplete);
        return;
      }
      showMessage(loc.notifications.resetBitPerfect);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  return { handleResetBitPerfect, handleTurnOffStage };
}
