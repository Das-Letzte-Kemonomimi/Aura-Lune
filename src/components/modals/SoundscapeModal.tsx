import React, { useId, useState } from 'react';
import { Waves, CloudRain, Disc, Flame, Flower, Headphones, Wind, Coffee, Sparkles, Volume2, VolumeX } from '../ui/icons';
import { type Language, type Translations, getTranslations } from '../../i18n';
import {
  soundscapeEngine,
  SOUNDSCAPE_PRESETS,
  type SoundscapeVolumes,
  type SoundscapePreset,
} from '../../utils/soundscapeAudio';
import { cn } from '../../utils/cn';
import { ToggleSwitch } from '../common/ToggleSwitch';
import { Button, Card, IconButton, IconTile, ModalBody, ModalHeader, ModalShell, RangeSlider, SectionHeader, SettingRow } from '../ui';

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

const PRESET_ICONS: Record<SoundscapePreset['id'], React.ReactNode> = {
  lofi_study: <Coffee />,
  rainy_tokyo: <CloudRain />,
  sakura_garden: <Flower />,
  warm_hearth: <Flame />,
  deep_focus: <Headphones />,
};

const percent = (volume: number) => `${Math.round(volume * 100)}%`;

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

      <ModalBody>
        <Card padding="sm" className="flex flex-col gap-3">
          <SectionHeader
            title={loc.soundscape.masterVolume}
            description={isMuted ? loc.soundscape.off : !soundscapeEngine.isSoundscapeActive() && loc.soundscape.allSilent}
            actions={
              <>
                <Button size="sm" onClick={handleResetAll}>
                  <VolumeX /> {loc.soundscape.resetZero}
                </Button>
                <ToggleSwitch checked={!isMuted} onChange={handleToggleEnabled} label={loc.soundscape.power} />
              </>
            }
          />
          <div className="flex items-center gap-3">
            <RangeSlider
              min={0}
              max={1}
              step={0.01}
              value={volumes.master}
              onChange={handleMasterChange}
              aria-label={loc.soundscape.masterVolume}
            />
            <span className="min-w-10 text-right text-ui font-bold tabular-nums">{percent(volumes.master)}</span>
          </div>
        </Card>

        <div>
          <h3 className="label-caps mb-2">{loc.soundscape.quickPresets}</h3>
          <div className="flex flex-wrap gap-2">
            {SOUNDSCAPE_PRESETS.map((preset) => (
              <Button key={preset.id} onClick={() => handleApplyPreset(preset)}>
                {PRESET_ICONS[preset.id]}
                {preset.name[currentLang]}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <h3 className="label-caps">{loc.soundscape.individualLayers}</h3>

          {CHANNELS.map((chan) => {
            const vol = volumes[chan.key];
            const isActive = vol > 0.01 && !isMuted;

            return (
              <Card key={chan.key} padding="xs" highlight={isActive && 'purple'} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <IconTile size="sm" tone={isActive ? 'purple' : 'neutral'}>
                      {chan.icon}
                    </IconTile>
                    <div className="min-w-0">
                      <div className={cn('text-ui font-semibold', isActive ? 'text-fg' : 'text-fg-secondary')}>
                        {loc.soundscape[chan.label]}
                      </div>
                      <div className="text-xs text-fg-muted">{loc.soundscape[chan.desc]}</div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className={cn('min-w-10 text-right text-ui font-bold tabular-nums', isActive ? 'text-fg' : 'text-fg-muted')}>
                      {percent(vol)}
                    </span>
                    <IconButton
                      size="sm"
                      variant="secondary"
                      label={vol > 0 ? loc.soundscape.mute : loc.soundscape.unmute}
                      onClick={() => handleChannelChange(chan.key, vol > 0 ? 0 : 0.6)}
                    >
                      {vol > 0 ? <Volume2 /> : <VolumeX />}
                    </IconButton>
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
