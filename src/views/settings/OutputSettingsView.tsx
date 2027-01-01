import React, { useEffect } from 'react';
import { Activity, RefreshCw, Speaker } from '../../components/ui/icons';
import { Button } from '../../components/ui';
import { useVisibleInterval } from '../../hooks/useVisibleInterval';
import { usePlatformCapabilities } from '../../utils/platform';
import { DeviceSoundProfiles, type DeviceSoundProfilesProps } from './audio/DeviceSoundProfiles';
import { OutputDeviceList, type OutputDeviceListProps } from './audio/OutputDeviceList';
import { PlayingThroughCard } from './audio/PlayingThroughCard';
import { SoundCardSetup, type SoundCardSetupProps } from './audio/SoundCardSetup';
import { SettingsPage } from './SettingsPage';

/** How often the device list is re-read while the tab is open (plugging in a headset). */
const REFRESH_MS = 3000;

export interface OutputSettingsViewProps extends OutputDeviceListProps, DeviceSoundProfilesProps, SoundCardSetupProps {
  onOpenHealthCheck: () => void;
  onRefreshDevices: () => void;
  onRefreshOutputs: () => void;
}

/** Output: the device in use, the device picker, per-device sound and each sound card's setup. */
export const OutputSettingsView: React.FC<OutputSettingsViewProps> = (props) => {
  const { loc, onOpenHealthCheck, onRefreshDevices, onRefreshOutputs } = props;
  const caps = usePlatformCapabilities();

  useEffect(() => {
    onRefreshDevices();
  }, [onRefreshDevices]);
  useVisibleInterval(onRefreshOutputs, REFRESH_MS);

  return (
    <SettingsPage
      title={loc.settings.nav.audio}
      icon={<Speaker />}
      actions={
        <>
          <Button onClick={onOpenHealthCheck}>
            <Activity /> {loc.settings.runHealthCheck}
          </Button>
          <Button variant="secondary" onClick={onRefreshDevices}>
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
