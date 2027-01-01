import { invoke } from '../../api/ipc';
import { FLAT_EQ_BANDS } from '../../types/equalizer';
import { useAttempt } from '../useAttempt';
import { useStableCallback } from '../useStableCallback';
import { rubberBandFor } from '../../utils/dspEngines';
import { fmt } from '../../utils/fmt';
import { vinylSimulator } from '../../utils/vinylSimulator';
import type { useAudioMasteringEffects } from '../useAudioMasteringEffects';
import type { useAudioSettings } from '../useAudioSettings';
import type { UseDspManagerOptions, useDspManager } from '../useDspManager';

interface Options
  extends UseDspManagerOptions,
    Pick<ReturnType<typeof useDspManager>, 'persistDspSettings' | 'setActiveDspVibe'>,
    Pick<ReturnType<typeof useAudioMasteringEffects>, 'applyLimiter' | 'applyStereoWidener'>,
    Pick<ReturnType<typeof useAudioSettings>, 'applyCrossfeed'> {}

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
}

const PROFILES = {
  vocal_air: {
    engine: 'anyRubberBand',
    pitch: 0,
    speed: 1,
    bands: [0, 0, -1, 0, 0, 1.5, 2.5, 2.0, 1.5, 0],
    widener: 0.35,
    limiter: true,
    tapeNoise: false,
  },
  lofi_tape: {
    engine: 'SoundTouch',
    pitch: -0.5,
    speed: 0.94,
    bands: [2.5, 2.0, 1.0, 0, 0, 0, -1.0, -2.0, -3.0, -4.0],
    crossfeed: true,
    tapeNoise: true,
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
  },
  nightcore: {
    engine: 'anyRubberBand',
    pitch: 2,
    speed: 1.25,
    bands: [3.0, 2.5, 0, 0, 1.0, 1.5, 2.0, 3.0, 3.5, 2.0],
    widener: 0.4,
    limiter: true,
    tapeNoise: false,
  },
  slowed: {
    engine: 'anyRubberBand',
    pitch: -1.5,
    speed: 0.84,
    bands: [2.5, 2.0, 1.0, 0, 0, 0, -1.0, -1.5, -2.0, -2.5],
    widener: 0.55,
    tapeNoise: false,
  },
} satisfies Record<string, SignatureProfile>;

const isProfileId = (id: string): id is keyof typeof PROFILES => Object.hasOwn(PROFILES, id);

/** The one-click sound profiles that set several effects together. */
export function useSignatureProfiles({
  status,
  setStatus,
  persistDspSettings,
  setActiveDspVibe,
  applyLimiter,
  applyStereoWidener,
  applyCrossfeed,
  showMessage,
  loc,
}: Options) {
  const attempt = useAttempt({ showMessage, loc });

  const applyProfile = async (profile: SignatureProfile) => {
    const { pitch, speed, widener, limiter, crossfeed } = profile;
    const target = profile.engine === 'anyRubberBand' ? rubberBandFor(status.engine) : profile.engine;
    const equalizer = { enabled: profile.bands !== null, bands: profile.bands ?? FLAT_EQ_BANDS };

    // Each part is shown as soon as the engine has it, so a later failure leaves no wrong switch.
    await invoke('set_dsp_params', { engine: target, pitchSemitones: pitch, tempoRatio: speed, rateRatio: speed });
    const sound = { engine: target, pitch_semitones: pitch, tempo_ratio: speed, rate_ratio: speed };
    setActiveDspVibe(null);
    setStatus((prev) => ({ ...prev, ...sound }));
    persistDspSettings({ ...status, ...sound });

    await invoke('set_equalizer_params', equalizer);
    setStatus((prev) => ({ ...prev, equalizer_enabled: equalizer.enabled, equalizer_bands: equalizer.bands }));

    // Switched off, the widener and crossfeed keep their amount and preset for the next time.
    if (widener === null) await applyStereoWidener(false);
    else if (widener !== undefined) await applyStereoWidener(true, widener);
    if (limiter !== undefined) await applyLimiter(limiter);
    if (crossfeed !== undefined) await applyCrossfeed(crossfeed, crossfeed ? 'Default' : undefined);

    vinylSimulator.setEnabled(profile.tapeNoise);
    if (profile.tapeNoise) {
      vinylSimulator.setMode('tape');
      vinylSimulator.setIntensity(0.32);
    }
  };

  const handleApplySignatureProfile = useStableCallback(async (profileId: string) => {
    if (!isProfileId(profileId)) return;
    await attempt(async () => {
      await applyProfile(PROFILES[profileId]);
      showMessage(fmt(loc.notifications.soundProfileApplied, loc.dsp.signatureProfile[profileId]));
    });
  });

  return { handleApplySignatureProfile };
}
