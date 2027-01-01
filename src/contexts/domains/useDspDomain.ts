import { useAudioMasteringEffects } from '../../hooks/useAudioMasteringEffects';
import { useAudioSettings } from '../../hooks/useAudioSettings';
import { useSignatureProfiles } from '../../hooks/libraryPlayback/useSignatureProfiles';
import { useBitPerfectReset } from '../../hooks/useBitPerfectReset';
import { useDspManager } from '../../hooks/useDspManager';
import type { useLibraryManager } from '../../hooks/useLibraryManager';
import { useSoundProfiles } from '../../hooks/useSoundProfiles';
import { joinManagers } from '../joinManagers';
import type { PlayerState } from './usePlayerState';
import type { PreferencesDomain } from './usePreferencesDomain';

export interface UseDspDomainOptions {
  player: PlayerState;
  preferences: PreferencesDomain;
  library: Pick<ReturnType<typeof useLibraryManager>, 'loadLibrary' | 'updateTracks'>;
}

export function useDspDomain({ player, preferences, library }: UseDspDomainOptions) {
  const { status, setStatus } = player;
  const { showMessage, loc } = preferences;

  const audio = useAudioSettings({ showMessage, loc, loadLibrary: library.loadLibrary, updateTracks: library.updateTracks });
  const dsp = useDspManager({ status, setStatus, showMessage, loc });
  // The sound remembered for each output device.
  const soundProfiles = useSoundProfiles({
    audio,
    adoptEqualizer: dsp.adoptEqualizer,
    settingsRestored: audio.settingsRestoredRef,
    showMessage,
    loc,
  });
  const effects = useAudioMasteringEffects({ showMessage, loc });
  const { handleResetBitPerfect, handleTurnOffStage } = useBitPerfectReset({ status, setStatus, showMessage, loc, dsp, effects, audio });
  const { handleApplySignatureProfile } = useSignatureProfiles({
    status,
    setStatus,
    persistDspSettings: dsp.persistDspSettings,
    setActiveDspVibe: dsp.setActiveDspVibe,
    applyLimiter: effects.applyLimiter,
    applyStereoWidener: effects.applyStereoWidener,
    applyCrossfeed: audio.applyCrossfeed,
    showMessage,
    loc,
  });

  return joinManagers([audio, dsp, soundProfiles, effects, { handleApplySignatureProfile }, { handleResetBitPerfect, handleTurnOffStage }]);
}

export type DspDomain = ReturnType<typeof useDspDomain>;
