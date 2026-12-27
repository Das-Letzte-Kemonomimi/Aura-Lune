import { useCallback, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { AudioCard, AudioOutputs } from '../types/audioDevices';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';

export interface UseAudioDevicesOptions {
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** The sound cards and outputs: which one plays, their profiles and the Bluetooth codec. */
export function useAudioDevices({ showMessage, loc }: UseAudioDevicesOptions) {
  const [cards, setCards] = useState<AudioCard[]>([]);

  const [outputs, setOutputs] = useState<AudioOutputs | null>(null);

  const refreshOutputs = useCallback(async () => {
    try {
      setOutputs((await invoke<AudioOutputs | null>('list_audio_outputs')) ?? null);
    } catch (e: unknown) {
      console.warn('Error fetching audio outputs:', errorMessage(e));
    }
  }, []);

  const refreshCards = useCallback(async () => {
    try {
      const res = await invoke<AudioCard[]>('list_devices');
      setCards(res);
    } catch (e: unknown) {
      console.warn('Error fetching audio devices:', errorMessage(e));
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    await Promise.all([refreshCards(), refreshOutputs()]);
  }, [refreshCards, refreshOutputs]);

  const handleSelectOutput = useCallback(async (device: string | null) => {
    // Show the choice at once; the refresh below reports where the sound really went.
    setOutputs((prev) => prev && { ...prev, selected: device });
    try {
      await invoke('set_audio_output', { device });
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
    await refreshOutputs();
  }, [loc.common.errorPrefix, refreshOutputs, showMessage]);

  const handleEnableProAudio = useCallback(async (cardName: string) => {
    try {
      await invoke('enable_pro_audio', { cardName });
      showMessage(fmt(loc.notifications.proAudioEnabledMsg, cardName));
      await refreshDevices();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, loc.notifications.proAudioEnabledMsg, refreshDevices, showMessage]);

  const handleDisableProAudio = useCallback(async (cardName: string) => {
    try {
      const fallback = await invoke<string>('disable_pro_audio', { cardName });
      showMessage(fmt(loc.notifications.proAudioDisabledMsg, fallback));
      await refreshDevices();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, loc.notifications.proAudioDisabledMsg, refreshDevices, showMessage]);

  const handleSetCardProfile = useCallback(async (cardName: string, profile: string) => {
    try {
      await invoke('set_card_profile', { cardName, profile });
      showMessage(fmt(loc.notifications.cardProfileActivated, cardName, profile));
      await refreshDevices();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, loc.notifications.cardProfileActivated, refreshDevices, showMessage]);

  const handleSetBluetoothCodec = useCallback(async (cardName: string, profile: string, codecLabel: string) => {
    try {
      await invoke('set_card_profile', { cardName, profile });
      showMessage(fmt(loc.notifications.bluetoothCodecChanged, codecLabel));
      await refreshDevices();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, loc.notifications.bluetoothCodecChanged, refreshDevices, showMessage]);

  return {
    cards,
    setCards,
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
