import React, { useId, useState } from 'react';
import { Waves, CloudRain, Disc, Flame, Wind, Coffee, Sparkles, RotateCcw } from '../ui/icons';
import { type Language, type Translations, getTranslations } from '../../i18n';
import {
  soundscapeEngine,
  SOUNDSCAPE_PRESETS,
  type SoundscapeVolumes,
  type SoundscapePreset,
} from '../../utils/soundscapeAudio';
import { cn } from '../../utils/cn';
import { ToggleSwitch } from '../common/ToggleSwitch';
import { Button, Card, ModalBody, ModalHeader, ModalShell, RangeSlider, SettingRow } from '../ui';
import { iconTileTones } from '../ui/tones';

type Channel = keyof Omit<SoundscapeVolumes, 'master'>;

const CHANNELS = [
  { key: 'rain', label: 'channelRain', desc: 'channelRainDesc', icon: <CloudRain size={18} /> },
  { key: 'vinyl', label: 'channelVinyl', desc: 'channelVinylDesc', icon: <Disc size={18} /> },
  { key: 'campfire', label: 'channelCampfire', desc: 'channelCampfireDesc', icon: <Flame size={18} /> },
  { key: 'wind_chimes', label: 'channelWind', desc: 'channelWindDesc', icon: <Wind size={18} /> },
  { key: 'cafe_brown', label: 'channelCafe', desc: 'channelCafeDesc', icon: <Coffee size={18} /> },
] as const satisfies readonly {
  key: Channel;
  label: keyof Translations['soundscape'];
  desc: keyof Translations['soundscape'];
  icon: React.ReactNode;
}[];

interface SoundscapeModalProps {
  onClose: () => void;
  currentLang?: Language;
}

export const SoundscapeModal: React.FC<SoundscapeModalProps> = ({
  onClose,
  currentLang = 'pl',
}) => {
  const loc = getTranslations(currentLang);
  const titleId = useId();
  const [volumes, setVolumes] = useState(() => soundscapeEngine.getVolumes());
  const [isMuted, setIsMuted] = useState(() => soundscapeEngine.getIsMuted());
  const [autoSync, setAutoSync] = useState(() => soundscapeEngine.isAutoSyncEnabled());

  const handleMasterChange = (val: number) => {
    soundscapeEngine.setMasterVolume(val);
    setVolumes(soundscapeEngine.getVolumes());
  };

  const handleChannelChange = (channel: Channel, val: number) => {
    soundscapeEngine.setChannelVolume(channel, val);
    setVolumes(soundscapeEngine.getVolumes());
  };

  const handleToggleEnabled = (enabled: boolean) => {
    soundscapeEngine.setEnabled(enabled);
    setIsMuted(!enabled);
  };

  const handleApplyPreset = (preset: SoundscapePreset) => {
    soundscapeEngine.applyPreset(preset);
    setVolumes(soundscapeEngine.getVolumes());
    setIsMuted(false);
  };

  const handleResetAll = () => {
    for (const { key } of CHANNELS) soundscapeEngine.setChannelVolume(key, 0);
    setVolumes(soundscapeEngine.getVolumes());
  };

  const handleAutoSyncChange = (enabled: boolean) => {
    soundscapeEngine.setAutoSyncEnabled(enabled);
    setAutoSync(enabled);
  };

  const isAnyActive = soundscapeEngine.isSoundscapeActive();

  return (
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.soundscape.title}
        subtitle={loc.soundscape.subtitle}
        icon={<Waves size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-5">
      {/* Master volume and state */}
      <Card padding="none" className="flex flex-col gap-3 px-4.5 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ToggleSwitch checked={!isMuted} onChange={handleToggleEnabled} label={loc.soundscape.power} />
            <div>
              <span className="text-md font-semibold">
                {loc.soundscape.masterVolume}
              </span>
              <div className="text-ui text-fg-secondary">
                {loc.soundscape[isMuted ? 'off' : isAnyActive ? 'active' : 'allSilent']}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="min-w-10 text-right text-sm font-bold">
              {Math.round(volumes.master * 100)}%
            </span>
            <Button size="sm" onClick={handleResetAll}>
              <RotateCcw /> {loc.soundscape.resetZero}
            </Button>
          </div>
        </div>

        <RangeSlider
          min={0}
          max={1}
          step={0.01}
          value={volumes.master}
          onChange={handleMasterChange}
          aria-label={loc.soundscape.masterVolume}
        />
      </Card>

      {/* Ready-made presets */}
      <div>
        <div className="mb-2 text-ui font-semibold text-fg-secondary">
          {loc.soundscape.quickPresets}
        </div>
        <div className="flex flex-wrap gap-2">
          {SOUNDSCAPE_PRESETS.map((preset) => (
            <Button key={preset.id} onClick={() => handleApplyPreset(preset)}>
              <span>{preset.icon}</span>
              <span>{preset.name[currentLang]}</span>
            </Button>
          ))}
        </div>
      </div>

      {/* Ambient channel list */}
      <div className="flex flex-col gap-2.5">
        <div className="text-ui font-semibold text-fg-secondary">
          {loc.soundscape.individualLayers}
        </div>

        {CHANNELS.map((chan) => {
          const vol = volumes[chan.key];
          const isActive = vol > 0.01 && !isMuted;

          return (
            <Card
              key={chan.key}
              padding="none"
              highlight={isActive && 'purple'}
              className="flex flex-col gap-2 rounded-2xl px-3.5 py-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className={cn('flex size-7.5 items-center justify-center rounded-lg', iconTileTones[isActive ? 'purple' : 'neutral'])}>
                    {chan.icon}
                  </div>
                  <div>
                    <div className={cn('text-sm font-semibold', isActive ? 'text-fg' : 'text-fg-secondary')}>
                      {loc.soundscape[chan.label]}
                    </div>
                    <div className="text-xs text-fg-secondary">
                      {loc.soundscape[chan.desc]}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className={cn('min-w-9.5 text-right text-ui font-bold', isActive ? 'text-fg' : 'text-fg-muted')}>
                    {Math.round(vol * 100)}%
                  </span>
                  <Button size="sm" onClick={() => handleChannelChange(chan.key, vol > 0 ? 0 : 0.6)}>
                    {vol > 0 ? loc.soundscape.mute : loc.soundscape.unmute}
                  </Button>
                </div>
              </div>

              <RangeSlider
                min={0}
                max={1}
                step={0.01}
                value={vol}
                onChange={(v) => handleChannelChange(chan.key, v)}
                aria-label={loc.soundscape[chan.label]}
              />
            </Card>
          );
        })}
      </div>

        {/* Sync with the anime particles option */}
        <Card padding="none" className="px-4">
          <SettingRow
            icon={<Sparkles size={16} />}
            title={loc.soundscape.autoSyncTitle}
            description={loc.soundscape.autoSyncDesc}
            control={
              <ToggleSwitch checked={autoSync} onChange={handleAutoSyncChange} label={loc.soundscape.autoSyncTitle} />
            }
          />
        </Card>
      </ModalBody>
    </ModalShell>
  );
};
