import React, { useId, useState } from 'react';
import { Check, ChevronDown, ChevronRight, X } from '../../../components/ui/icons';
import { Button, Chip, Select, SettingRow, SettingsGroup } from '../../../components/ui';
import type { AudioCard } from '../../../types/audioDevices';
import type { AudioSettingsProps } from './audioSettingsProps';

export type SoundCardSetupProps = Pick<
  AudioSettingsProps,
  'cards' | 'loc' | 'onDisableProAudio' | 'onEnableProAudio' | 'onSetCardProfile' | 'onSetBluetoothCodec'
>;

const codecLabel = (codec: string) => {
  if (codec === 'Ldac') return 'Sony LDAC (High-Res 990 kbps)';
  if (codec === 'AptxHd') return 'aptX HD';
  if (codec === 'SbcXq') return 'SBC-XQ (High Quality)';
  return codec;
};

type CardSectionProps = Omit<SoundCardSetupProps, 'cards'> & { card: AudioCard };

/** One sound card: a summary line that expands into its profile, Pro Audio and codec controls. */
const CardSection: React.FC<CardSectionProps> = ({
  card,
  loc,
  onDisableProAudio,
  onEnableProAudio,
  onSetCardProfile,
  onSetBluetoothCodec,
}) => {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const active = card.profiles.find((p) => p.name === card.active_profile);
  // The active profile stays selectable even when the system reports it as unavailable.
  const profiles = card.profiles.filter((p) => (p.available && !p.bluetooth_codec) || p === active);
  const codecProfiles = card.is_bluetooth ? card.profiles.filter((p) => p.bluetooth_codec) : [];
  const proAudioReady = card.profiles.some((p) => p.is_pro_audio);
  const proAudioOn = card.active_profile === 'pro-audio';

  return (
    <div>
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/5"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
        <span className="min-w-0 flex-1 truncate text-ui font-semibold text-fg">{card.description}</span>
        <span className="max-w-1/2 truncate text-xs text-fg-muted">
          {active?.description || card.active_profile}
        </span>
      </button>

      {open && (
        <div id={panelId} className="border-t border-line bg-black/20 pl-4">
          <SettingRow
            compact
            title={loc.settings.output.profile}
            control={
              <Select<string>
                aria-label={`${loc.settings.output.profile}: ${card.description}`}
                value={card.active_profile ?? ''}
                options={profiles.map((p) => ({ value: p.name, label: p.description || p.name }))}
                onChange={(profile) => onSetCardProfile(card.name, profile)}
                align="end"
                className="w-72 max-w-full"
              />
            }
          />

          {proAudioReady && (
            <SettingRow
              compact
              title="Pro Audio"
              control={
                proAudioOn ? (
                  <Button variant="tinted" tone="pink" size="sm" onClick={() => onDisableProAudio(card.name)}>
                    <X /> {loc.settings.proAudioOff}
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => onEnableProAudio(card.name)}>
                    <Check /> {loc.settings.proAudioOn}
                  </Button>
                )
              }
            />
          )}

          {codecProfiles.length > 0 && (
            <SettingRow compact title={loc.settings.bluetoothCodecSelect}>
              <div className="flex flex-wrap gap-1.5">
                {codecProfiles.map((p) => (
                  <Chip
                    key={p.name}
                    size="xs"
                    tone="cyan"
                    pressed={card.active_profile === p.name}
                    onClick={() => onSetBluetoothCodec(card.name, p.bluetooth_codec ?? '')}
                  >
                    {codecLabel(p.bluetooth_codec ?? '')}
                  </Chip>
                ))}
              </div>
            </SettingRow>
          )}
        </div>
      )}
    </div>
  );
};

/** The advanced part of the Output tab: which mode each sound card runs in. */
export const SoundCardSetup: React.FC<SoundCardSetupProps> = ({ cards, ...rest }) => {
  if (cards.length === 0) return null;
  return (
    <SettingsGroup label={rest.loc.settings.output.cardSetup} description={rest.loc.settings.output.cardSetupHint}>
      {cards.map((card) => (
        <CardSection key={card.name} card={card} {...rest} />
      ))}
    </SettingsGroup>
  );
};
