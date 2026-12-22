import React, { useEffect } from 'react';
import { Activity, RefreshCw, Speaker } from '../../components/ui/icons';
import { Button } from '../../components/ui';
import { usePlatformCapabilities } from '../../utils/platform';
import { DeviceSoundProfiles } from './audio/DeviceSoundProfiles';
import { OutputDeviceList } from './audio/OutputDeviceList';
import { PlayingThroughCard } from './audio/PlayingThroughCard';
import { SoundCardSetup } from './audio/SoundCardSetup';
import type { AudioSettingsProps } from './audio/audioSettingsProps';
import { SettingsPage } from './SettingsPage';

/** How often the device list is re-read while the tab is open (plugging in a headset). */
const REFRESH_MS = 3000;

export type OutputSettingsViewProps = Pick<
  AudioSettingsProps,
  | 'loc'
  | 'onOpenHealthCheck'
  | 'onRefreshDevices'
  | 'outputs'
  | 'onRefreshOutputs'
  | 'onSelectOutput'
  | 'soundProfiles'
  | 'onRefreshSoundProfiles'
  | 'onRememberSoundProfile'
  | 'onForgetSoundProfile'
  | 'cards'
  | 'onDisableProAudio'
  | 'onEnableProAudio'
  | 'onSetCardProfile'
  | 'onSetBluetoothCodec'
>;

/** Output: the device in use, the device picker, per-device sound and each sound card's setup. */
export const OutputSettingsView: React.FC<OutputSettingsViewProps> = (props) => {
  const { loc, onOpenHealthCheck, onRefreshDevices, onRefreshOutputs } = props;
  const caps = usePlatformCapabilities();

  useEffect(() => {
    onRefreshDevices();
    const timer = window.setInterval(onRefreshOutputs, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [onRefreshDevices, onRefreshOutputs]);

  return (
    <SettingsPage
      title={loc.settings.nav.audio}
      icon={<Speaker />}
      tone="green"
      actions={
        <>
          <Button onClick={onOpenHealthCheck}>
            <Activity /> {loc.settings.runHealthCheck}
          </Button>
          <Button variant="tinted" tone="green" onClick={onRefreshDevices}>
            <RefreshCw /> {loc.library.refresh}
          </Button>
        </>
      }
    >
      <PlayingThroughCard {...props} />
      <OutputDeviceList {...props} />
      <DeviceSoundProfiles {...props} />
      {caps.supports_card_profiles && <SoundCardSetup {...props} />}
    </SettingsPage>
  );
};
