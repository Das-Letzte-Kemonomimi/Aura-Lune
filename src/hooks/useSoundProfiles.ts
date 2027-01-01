import { useEffect, useState, type RefObject } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { AppliedSoundProfile, SoundProfilesOverview } from '../types/soundProfiles';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import type { useAudioSettings } from './useAudioSettings';
import type { useDspManager } from './useDspManager';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

export const SOUND_PROFILE_EVENT = 'auralune://sound-profile-applied';

type AudioControls = Pick<
  ReturnType<typeof useAudioSettings>,
  | 'setCrossfeedEnabled'
  | 'setCrossfeedPreset'
  | 'setCrossfeedFcut'
  | 'setCrossfeedFeed'
  | 'setReplaygainMode'
  | 'setReplaygainPreAmp'
  | 'setReplaygainFallbackGain'
  | 'setReplaygainPreventClipping'
>;

export interface UseSoundProfilesOptions extends Messenger {
  audio: AudioControls;
  adoptEqualizer: ReturnType<typeof useDspManager>['adoptEqualizer'];
  /** Resolves once the saved sound settings have been sent to the engine. */
  settingsRestored: RefObject<Promise<unknown>>;
}

/**
 * Per-device sound profiles. The backend decides which sound is loaded; this keeps the controls
 * (and the settings the UI saves itself) in step with it.
 */
export function useSoundProfiles({ audio, adoptEqualizer, settingsRestored, showMessage, loc }: UseSoundProfilesOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [soundProfiles, setSoundProfiles] = useState<SoundProfilesOverview | null>(null);

  const adopt = useStableCallback(({ profile }: AppliedSoundProfile) => {
    audio.setCrossfeedEnabled(profile.crossfeed.enabled);
    audio.setCrossfeedPreset(profile.crossfeed.preset);
    audio.setCrossfeedFcut(profile.crossfeed.fcut_hz);
    audio.setCrossfeedFeed(profile.crossfeed.feed_tenth_db);
    audio.setReplaygainMode(profile.replaygain.mode);
    audio.setReplaygainPreAmp(profile.replaygain.pre_amp_db);
    audio.setReplaygainFallbackGain(profile.replaygain.fallback_gain_db);
    audio.setReplaygainPreventClipping(profile.replaygain.prevent_clipping);
    adoptEqualizer(profile.equalizer_bands, profile.equalizer_preamp_db, profile.auto_eq_name);
  });

  const refreshSoundProfiles = useStableCallback(() =>
    invoke<SoundProfilesOverview>('get_sound_profiles')
      .then(setSoundProfiles)
      .catch(logFailure('Failed to read the sound profiles')),
  );

  useTauriEvent<AppliedSoundProfile>(SOUND_PROFILE_EVENT, (applied) => {
    adopt(applied);
    showMessage(
      applied.device_label
        ? fmt(loc.notifications.soundProfileLoaded, applied.device_label)
        : loc.notifications.soundProfileShared,
    );
    void refreshSoundProfiles();
  });

  // The backend waits for this: loading earlier would be undone by the restored settings.
  useEffect(() => {
    settingsRestored.current
      .then(() => invoke<AppliedSoundProfile | null>('start_sound_profiles'))
      .then((applied) => applied && adopt(applied))
      .catch(logFailure('Failed to start the sound profiles'));
  }, [adopt, settingsRestored]);

  const rememberSoundProfile = useStableCallback(async () => {
    await attempt(async () => setSoundProfiles(await invoke<SoundProfilesOverview>('remember_sound_profile')));
  });

  const forgetSoundProfile = useStableCallback(async (device: string) => {
    await attempt(async () => setSoundProfiles(await invoke<SoundProfilesOverview>('forget_sound_profile', { device })));
  });

  return { soundProfiles, refreshSoundProfiles, rememberSoundProfile, forgetSoundProfile };
}
