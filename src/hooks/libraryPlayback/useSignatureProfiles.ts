import { errorMessage, invoke } from '../../api/ipc';
import { useStableCallback } from '../useStableCallback';
import { rubberBandFor } from '../../utils/dspEngines';
import { vinylSimulator } from '../../utils/vinylSimulator';
import type { DspEngineType } from '../../types/playback';
import type { UseLibraryPlaybackActionsOptions } from '../useLibraryPlaybackActions';

type Options = Pick<
  UseLibraryPlaybackActionsOptions,
  | 'setStatus'
  | 'showMessage'
  | 'loc'
> & {
  engine: DspEngineType;
};

/** The one-click sound profiles that set several effects together. */
export function useSignatureProfiles({
  engine,
  setStatus,
  showMessage,
  loc,
}: Options) {
  // Auralune signature profiles (mastering sound profiles)
  const handleApplySignatureProfile = useStableCallback(async (profileId: string) => {
    const rubberBand = rubberBandFor(engine);
    try {
      if (profileId === 'vocal_air') {
        await invoke('set_dsp_params', {
          engine: rubberBand,
          pitchSemitones: 0.0,
          tempoRatio: 1.0,
          rateRatio: 1.0,
        });
        const vocalBands = [0, 0, -1, 0, 0, 1.5, 2.5, 2.0, 1.5, 0];
        await invoke('set_equalizer_params', { enabled: true, bands: vocalBands });
        await invoke('set_stereo_widener', { active: true, amount: 0.35 });
        await invoke('set_limiter_enabled', { enabled: true });
        vinylSimulator.setEnabled(false);
        setStatus((prev) => ({
          ...prev,
          engine: rubberBand,
          pitch_semitones: 0.0,
          tempo_ratio: 1.0,
          rate_ratio: 1.0,
          equalizer_enabled: true,
          equalizer_bands: vocalBands,
        }));
        showMessage('🌸 Applied profile: Anime Vocal Air (clean vocals, wider stage)');
      } else if (profileId === 'lofi_tape') {
        await invoke('set_dsp_params', {
          engine: 'SoundTouch',
          pitchSemitones: -0.5,
          tempoRatio: 0.94,
          rateRatio: 0.94,
        });
        const tapeBands = [2.5, 2.0, 1.0, 0, 0, 0, -1.0, -2.0, -3.0, -4.0];
        await invoke('set_equalizer_params', { enabled: true, bands: tapeBands });
        await invoke('set_crossfeed_config', {
          config: { enabled: true, preset: 'Default', fcut_hz: 700, feed_tenth_db: 45 },
        });
        vinylSimulator.setEnabled(true);
        vinylSimulator.setMode('tape');
        vinylSimulator.setIntensity(0.32);
        setStatus((prev) => ({
          ...prev,
          engine: 'SoundTouch',
          pitch_semitones: -0.5,
          tempo_ratio: 0.94,
          rate_ratio: 0.94,
          equalizer_enabled: true,
          equalizer_bands: tapeBands,
        }));
        showMessage(loc.notifications.lofiPresetApplied);
      } else if (profileId === 'bit_perfect') {
        await invoke('set_dsp_params', {
          engine: 'Bypass',
          pitchSemitones: 0.0,
          tempoRatio: 1.0,
          rateRatio: 1.0,
        });
        await invoke('set_equalizer_params', { enabled: false, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
        await invoke('set_stereo_widener', { active: false, amount: 0.0 });
        await invoke('set_limiter_enabled', { enabled: false });
        await invoke('set_crossfeed_config', {
          config: { enabled: false, preset: 'Default', fcut_hz: 700, feed_tenth_db: 45 },
        });
        vinylSimulator.setEnabled(false);
        setStatus((prev) => ({
          ...prev,
          engine: 'Bypass',
          pitch_semitones: 0.0,
          tempo_ratio: 1.0,
          rate_ratio: 1.0,
          equalizer_enabled: false,
          equalizer_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        }));
        showMessage('🎧 Applied profile: Audiophile Bit-Perfect (passthrough without DSP)');
      } else if (profileId === 'nightcore') {
        await invoke('set_dsp_params', {
          engine: rubberBand,
          pitchSemitones: 2.0,
          tempoRatio: 1.25,
          rateRatio: 1.25,
        });
        const clubBands = [3.0, 2.5, 0, 0, 1.0, 1.5, 2.0, 3.0, 3.5, 2.0];
        await invoke('set_equalizer_params', { enabled: true, bands: clubBands });
        await invoke('set_limiter_enabled', { enabled: true });
        await invoke('set_stereo_widener', { active: true, amount: 0.40 });
        vinylSimulator.setEnabled(false);
        setStatus((prev) => ({
          ...prev,
          engine: rubberBand,
          pitch_semitones: 2.0,
          tempo_ratio: 1.25,
          rate_ratio: 1.25,
          equalizer_enabled: true,
          equalizer_bands: clubBands,
        }));
        showMessage('⚡ Applied profile: Nightcore Club Anthem (+2 st, 1.25x, Limiter)');
      } else if (profileId === 'slowed') {
        await invoke('set_dsp_params', {
          engine: rubberBand,
          pitchSemitones: -1.5,
          tempoRatio: 0.84,
          rateRatio: 0.84,
        });
        const ambientBands = [2.5, 2.0, 1.0, 0, 0, 0, -1.0, -1.5, -2.0, -2.5];
        await invoke('set_equalizer_params', { enabled: true, bands: ambientBands });
        await invoke('set_stereo_widener', { active: true, amount: 0.55 });
        vinylSimulator.setEnabled(false);
        setStatus((prev) => ({
          ...prev,
          engine: rubberBand,
          pitch_semitones: -1.5,
          tempo_ratio: 0.84,
          rate_ratio: 0.84,
          equalizer_enabled: true,
          equalizer_bands: ambientBands,
        }));
        showMessage('🌌 Applied profile: Ambient Slowed & Space (0.84x, -1.5 st, Wide M/S)');
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  return { handleApplySignatureProfile };
}
