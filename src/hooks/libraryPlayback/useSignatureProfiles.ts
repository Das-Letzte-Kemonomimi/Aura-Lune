import { errorMessage, invoke } from '../../api/ipc';
import { useStableCallback } from '../useStableCallback';
import { rubberBandFor } from '../../utils/dspEngines';
import { vinylSimulator } from '../../utils/vinylSimulator';
import type { Translations } from '../../i18n';
import type { DspEngineType } from '../../types/playback';
import type { useAudioMasteringEffects } from '../useAudioMasteringEffects';
import type { useAudioSettings } from '../useAudioSettings';
import type { UseDspManagerOptions, useDspManager } from '../useDspManager';

interface Options
  extends Pick<UseDspManagerOptions, 'setStatus' | 'showMessage' | 'loc'>,
    Pick<ReturnType<typeof useDspManager>, 'persistDspSettings'>,
    Pick<ReturnType<typeof useAudioMasteringEffects>, 'applyLimiter' | 'applyStereoWidener'>,
    Pick<ReturnType<typeof useAudioSettings>, 'applyCrossfeed'> {
  engine: DspEngineType;
}

/** Parts that are not listed stay as they are. */
interface SignatureProfile {
  engine: 'Bypass' | 'SoundTouch' | 'anyRubberBand';
  pitch: number;
  /** Tempo and rate. */
  speed: number;
  /** `null` switches the equalizer off. */
  bands: number[] | null;
  /** Amount of the stereo widener; `null` switches it off. */
  widener?: number | null;
  limiter?: boolean;
  crossfeed?: boolean;
  tapeNoise: boolean;
  message: (loc: Translations) => string;
}

const PROFILES: Record<string, SignatureProfile> = {
  vocal_air: {
    engine: 'anyRubberBand',
    pitch: 0,
    speed: 1,
    bands: [0, 0, -1, 0, 0, 1.5, 2.5, 2.0, 1.5, 0],
    widener: 0.35,
    limiter: true,
    tapeNoise: false,
    message: () => '🌸 Applied profile: Anime Vocal Air (clean vocals, wider stage)',
  },
  lofi_tape: {
    engine: 'SoundTouch',
    pitch: -0.5,
    speed: 0.94,
    bands: [2.5, 2.0, 1.0, 0, 0, 0, -1.0, -2.0, -3.0, -4.0],
    crossfeed: true,
    tapeNoise: true,
    message: (loc) => loc.notifications.lofiPresetApplied,
  },
  bit_perfect: {
    engine: 'Bypass',
    pitch: 0,
    speed: 1,
    bands: null,
    widener: null,
    limiter: false,
    crossfeed: false,
    tapeNoise: false,
    message: () => '🎧 Applied profile: Audiophile Bit-Perfect (passthrough without DSP)',
  },
  nightcore: {
    engine: 'anyRubberBand',
    pitch: 2,
    speed: 1.25,
    bands: [3.0, 2.5, 0, 0, 1.0, 1.5, 2.0, 3.0, 3.5, 2.0],
    widener: 0.4,
    limiter: true,
    tapeNoise: false,
    message: () => '⚡ Applied profile: Nightcore Club Anthem (+2 st, 1.25x, Limiter)',
  },
  slowed: {
    engine: 'anyRubberBand',
    pitch: -1.5,
    speed: 0.84,
    bands: [2.5, 2.0, 1.0, 0, 0, 0, -1.0, -1.5, -2.0, -2.5],
    widener: 0.55,
    tapeNoise: false,
    message: () => '🌌 Applied profile: Ambient Slowed & Space (0.84x, -1.5 st, Wide M/S)',
  },
};

/** The one-click sound profiles that set several effects together. */
export function useSignatureProfiles({
  engine,
  setStatus,
  persistDspSettings,
  applyLimiter,
  applyStereoWidener,
  applyCrossfeed,
  showMessage,
  loc,
}: Options) {
  const applyProfile = async (profile: SignatureProfile) => {
    const { pitch, speed, widener, limiter, crossfeed } = profile;
    const target = profile.engine === 'anyRubberBand' ? rubberBandFor(engine) : profile.engine;
    const equalizer = { enabled: profile.bands !== null, bands: profile.bands ?? new Array<number>(10).fill(0) };

    // Each part is shown as soon as the engine has it, so a later failure leaves no wrong switch.
    await invoke('set_dsp_params', { engine: target, pitchSemitones: pitch, tempoRatio: speed, rateRatio: speed });
    setStatus((prev) => ({
      ...prev,
      engine: target,
      pitch_semitones: pitch,
      tempo_ratio: speed,
      rate_ratio: speed,
    }));
    persistDspSettings(target, pitch, speed, speed);

    await invoke('set_equalizer_params', equalizer);
    setStatus((prev) => ({ ...prev, equalizer_enabled: equalizer.enabled, equalizer_bands: equalizer.bands }));

    // Switched off, the widener and crossfeed keep their amount and preset for the next time.
    if (widener === null) await applyStereoWidener(false);
    else if (widener !== undefined) await applyStereoWidener(true, widener);
    if (limiter !== undefined) await applyLimiter(limiter);
    if (crossfeed === true) await applyCrossfeed(true, 'Default');
    else if (crossfeed === false) await applyCrossfeed(false);

    vinylSimulator.setEnabled(profile.tapeNoise);
    if (profile.tapeNoise) {
      vinylSimulator.setMode('tape');
      vinylSimulator.setIntensity(0.32);
    }
  };

  const handleApplySignatureProfile = useStableCallback(async (profileId: string) => {
    if (!Object.hasOwn(PROFILES, profileId)) return;
    const profile = PROFILES[profileId];
    try {
      await applyProfile(profile);
      showMessage(profile.message(loc));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  return { handleApplySignatureProfile };
}
