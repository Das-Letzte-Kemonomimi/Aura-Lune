import React from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { DynamicsState } from '../components/modals/DynamicsStudioModal';
import type { PlaybackStatus, ProcessingStage } from '../types/playback';
import type { ParametricEqStateDto } from '../utils/parametricEqMath';
import { savePeqState } from '../utils/peqPersistence';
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
    'handleBassBoostChange' | 'handleToggleStereoWidener' | 'handleToggleLimiter'
  >;
  audio: Pick<
    ReturnType<typeof useAudioSettings>,
    'handleSetReplayGain' | 'handleSetCrossfeed' | 'replaygainPreAmp' | 'crossfeedPreset'
  >;
}

/**
 * "Reset to Bit-Perfect": switches off every stage the engine reports as changing the audio, through
 * the handler that owns it, so its control and saved setting follow. The volume is left alone:
 * jumping to full volume could hurt ears and speakers.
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
  return useStableCallback(async () => {
    const active = new Set<ProcessingStage>(status.processing_stages);
    try {
      if (active.has('stem_mixer')) await dsp.handleRestoreOriginalTrack();
      if (active.has('dsp_engine') || active.has('pitch_tempo')) {
        await dsp.handleResetDsp();
        await dsp.handleEngineChange('Bypass');
      }
      if (active.has('reverb')) await dsp.handleUpdateReverb(false);
      if (active.has('graphic_eq')) {
        await invoke('set_equalizer_enabled', { enabled: false });
        setStatus((prev) => ({ ...prev, equalizer_enabled: false }));
      }
      if (active.has('preamp')) await dsp.handlePreampChange(0);
      if (active.has('parametric_eq')) {
        const eqState = await invoke<ParametricEqStateDto>('get_parametric_eq_state');
        const disabled = { ...eqState, enabled: false };
        await invoke('set_parametric_eq_state', { eqState: disabled });
        await savePeqState(disabled);
      }
      if (active.has('bass_boost')) await effects.handleBassBoostChange(0);
      if (active.has('compressor') || active.has('saturator')) {
        const dynamics = await invoke<DynamicsState>('get_dynamics_state');
        await invoke('set_dynamics_state', {
          dynamicsState: {
            ...dynamics,
            compressor: { ...dynamics.compressor, enabled: false },
            saturator: { ...dynamics.saturator, enabled: false },
          },
        });
      }
      if (active.has('stereo_widener')) await effects.handleToggleStereoWidener(false);
      if (active.has('crossfeed')) await audio.handleSetCrossfeed(false, audio.crossfeedPreset);
      if (active.has('replay_gain')) await audio.handleSetReplayGain('Off', audio.replaygainPreAmp);
      // After ReplayGain: its clipping protection can hold the limiter on.
      if (active.has('limiter')) await effects.handleToggleLimiter(false);
      showMessage(loc.notifications.resetBitPerfect);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });
}
