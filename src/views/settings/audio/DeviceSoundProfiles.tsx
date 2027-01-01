import React, { useEffect } from 'react';
import { Button, SettingRow, SettingsGroup } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';
import { ToggleRow } from '../ToggleRow';
import type { SoundProfilesOverview } from '../../../types/soundProfiles';
import type { PlayingThroughCardProps } from './PlayingThroughCard';

export interface DeviceSoundProfilesProps extends PlayingThroughCardProps {
  /** Per-device sound profiles; `null` until first read. */
  soundProfiles: SoundProfilesOverview | null;
  onRefreshSoundProfiles: () => void;
  onRememberSoundProfile: () => void;
  onForgetSoundProfile: (device: string) => void;
}

/** Opt-in per device: the current one has a switch, other remembered ones can be forgotten. */
export const DeviceSoundProfiles: React.FC<DeviceSoundProfilesProps> = ({
  loc,
  outputs,
  soundProfiles,
  onRefreshSoundProfiles,
  onRememberSoundProfile,
  onForgetSoundProfile,
}) => {
  const text = loc.settings.output.soundProfiles;
  // Read again whenever the sound may have moved to another device.
  useEffect(() => {
    onRefreshSoundProfiles();
  }, [onRefreshSoundProfiles, outputs?.active, outputs?.selected, outputs?.system_default]);

  if (!soundProfiles) return null;
  const { current, saved } = soundProfiles;
  const others = saved.filter((entry) => entry.device !== current?.device);
  if (!current && others.length === 0) return null;

  return (
    <SettingsGroup label={text.title} description={text.hint}>
      {current && (
        <ToggleRow
          title={fmt(text.remember, current.label)}
          checked={saved.some((entry) => entry.device === current.device)}
          onChange={(on) => (on ? onRememberSoundProfile() : onForgetSoundProfile(current.device))}
        />
      )}
      {others.map((entry) => (
        <SettingRow
          key={entry.device}
          compact
          title={entry.label}
          description={text.saved}
          control={
            <Button size="sm" aria-label={fmt(text.forgetDevice, entry.label)} onClick={() => onForgetSoundProfile(entry.device)}>
              {text.forget}
            </Button>
          }
        />
      ))}
    </SettingsGroup>
  );
};
