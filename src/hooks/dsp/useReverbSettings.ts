import { useCallback, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';

/** The Freeverb reverb. */
export function useReverbSettings() {
  const [reverbEnabled, setReverbEnabled] = useState<boolean>(false);
  const [reverbRoomSize, setReverbRoomSize] = useState<number>(0.5);
  const [reverbDamping, setReverbDamping] = useState<number>(0.5);
  const [reverbWidth, setReverbWidth] = useState<number>(1.0);
  const [reverbLevel, setReverbLevel] = useState<number>(0.2);

  // Reverb Handlers
  const handleUpdateReverb = useCallback(
    async (
      enabled: boolean,
      roomSize: number = reverbRoomSize,
      damping: number = reverbDamping,
      width: number = reverbWidth,
      level: number = reverbLevel
    ) => {
      setReverbEnabled(enabled);
      setReverbRoomSize(roomSize);
      setReverbDamping(damping);
      setReverbWidth(width);
      setReverbLevel(level);
      try {
        await invoke('set_reverb_params', {
          enabled,
          roomSize,
          damping,
          width,
          level,
        });
        return true;
      } catch (e: unknown) {
        console.warn('Failed to update the reverb parameters:', errorMessage(e));
        return false;
      }
    },
    [reverbRoomSize, reverbDamping, reverbWidth, reverbLevel]
  );

  return {
    reverbEnabled,
    setReverbEnabled,
    reverbRoomSize,
    setReverbRoomSize,
    reverbDamping,
    setReverbDamping,
    reverbWidth,
    setReverbWidth,
    reverbLevel,
    setReverbLevel,
    handleUpdateReverb,
  };
}
