import { useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { AudioCard, AudioOutputs } from '../types/audioDevices';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

/** The sound cards and outputs: which one plays, their profiles and the Bluetooth codec. */
export function useAudioDevices({ showMessage, loc }: Messenger) {
  const attempt = useAttempt({ showMessage, loc });
  const [cards, setCards] = useState<AudioCard[]>([]);
  const [outputs, setOutputs] = useState<AudioOutputs | null>(null);

  const refreshOutputs = useStableCallback(() =>
    invoke<AudioOutputs | null>('list_audio_outputs')
      .then(setOutputs)
      .catch(logFailure('Error fetching audio outputs')),
  );

  const refreshDevices = useStableCallback(async () => {
    const refreshCards = invoke<AudioCard[]>('list_devices')
      .then(setCards)
      .catch(logFailure('Error fetching audio devices'));
    await Promise.all([refreshCards, refreshOutputs()]);
  });

  const handleSelectOutput = useStableCallback(async (device: string | null) => {
    // Show the choice at once; the refresh below reports where the sound really went.
    setOutputs((prev) => prev && { ...prev, selected: device });
    await attempt(() => invoke('set_audio_output', { device }));
    await refreshOutputs();
  });

  /** Changes a sound card, says so with the message `change` answers, and shows the new state. */
  const changeCard = async (change: () => Promise<string>) => {
    await attempt(async () => {
      showMessage(await change());
      await refreshDevices();
    });
  };

  const handleEnableProAudio = useStableCallback((cardName: string) =>
    changeCard(async () => {
      await invoke('enable_pro_audio', { cardName });
      return fmt(loc.notifications.proAudioEnabledMsg, cardName);
    }),
  );

  const handleDisableProAudio = useStableCallback((cardName: string) =>
    changeCard(async () => {
      const fallback = await invoke<string>('disable_pro_audio', { cardName });
      return fmt(loc.notifications.proAudioDisabledMsg, fallback);
    }),
  );

  const handleSetCardProfile = useStableCallback((cardName: string, profile: string) =>
    changeCard(async () => {
      await invoke('set_card_profile', { cardName, profile });
      return fmt(loc.notifications.cardProfileActivated, cardName, profile);
    }),
  );

  const handleSetBluetoothCodec = useStableCallback((cardName: string, profile: string, codecLabel: string) =>
    changeCard(async () => {
      await invoke('set_card_profile', { cardName, profile });
      return fmt(loc.notifications.bluetoothCodecChanged, codecLabel);
    }),
  );

  return {
    cards,
    refreshDevices,
    outputs,
    refreshOutputs,
    handleSelectOutput,
    handleEnableProAudio,
    handleDisableProAudio,
    handleSetCardProfile,
    handleSetBluetoothCodec,
  };
}
