import { useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { useStableCallback } from '../useStableCallback';

/** The Freeverb reverb. */
export function useReverbSettings() {
  const [reverb, setReverb] = useState({ enabled: false, roomSize: 0.5, damping: 0.5, width: 1, level: 0.2 });

  const handleUpdateReverb = useStableCallback(
    async (
      enabled: boolean,
      roomSize: number = reverb.roomSize,
      damping: number = reverb.damping,
      width: number = reverb.width,
      level: number = reverb.level,
    ) => {
      const next = { enabled, roomSize, damping, width, level };
      setReverb(next);
      try {
        await invoke('set_reverb_params', next);
        return true;
      } catch (e: unknown) {
        console.warn('Failed to update the reverb parameters:', errorMessage(e));
        return false;
      }
    },
  );

  return {
    reverbEnabled: reverb.enabled,
    reverbRoomSize: reverb.roomSize,
    reverbDamping: reverb.damping,
    reverbWidth: reverb.width,
    reverbLevel: reverb.level,
    handleUpdateReverb,
  };
}
