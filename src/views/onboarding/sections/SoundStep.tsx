import { useEffect } from 'react';
import { ToggleCard } from '../../../components/ui';
import { BarChart2 } from '../../../components/ui/icons';
import { useVisibleInterval } from '../../../hooks/useVisibleInterval';
import type { Translations } from '../../../i18n';
import type { AudioOutputs } from '../../../types/audioDevices';
import { OutputDeviceList } from '../../settings/audio/OutputDeviceList';

/** How often the device list is read again while the step is open (plugging in a headset). */
const REFRESH_MS = 3000;

export interface SoundStepProps {
  loc: Translations;
  outputs: AudioOutputs | null;
  onRefreshOutputs: () => void;
  onSelectOutput: (device: string | null) => void;
  listeningHistoryEnabled: boolean;
  onListeningHistoryChange: (enabled: boolean) => void;
}

/** Step 4: where the sound goes, and whether plays are counted for Recap. */
export function SoundStep({
  loc,
  outputs,
  onRefreshOutputs,
  onSelectOutput,
  listeningHistoryEnabled,
  onListeningHistoryChange,
}: SoundStepProps) {
  useEffect(() => {
    onRefreshOutputs();
  }, [onRefreshOutputs]);
  useVisibleInterval(onRefreshOutputs, REFRESH_MS);

  return (
    <>
      <OutputDeviceList loc={loc} outputs={outputs} onSelectOutput={onSelectOutput} />
      <ToggleCard
        icon={<BarChart2 />}
        title={loc.onboarding.recapTitle}
        description={loc.onboarding.recapDesc}
        checked={listeningHistoryEnabled}
        onChange={onListeningHistoryChange}
      />
    </>
  );
}
