import React from 'react';
import { CassetteTape, Headphones, Mic2, Moon, Save, Zap } from '../../../components/ui/icons';
import type { DspStudioViewProps } from '../DspStudioView';
import { Button, Card, CardOpenButton, IconTile, SectionHeader, TextField } from '../../../components/ui';

type DspPresetManagerProps = Pick<
  DspStudioViewProps,
  | 'loc'
  | 'presets'
  | 'newPresetName'
  | 'setNewPresetName'
  | 'handleSavePreset'
  | 'handleApplySignatureProfile'
  | 'handleLoadPreset'
>;

export const DspPresetManager: React.FC<DspPresetManagerProps> = ({
  handleApplySignatureProfile,
  handleLoadPreset,
  handleSavePreset,
  loc,
  newPresetName,
  presets,
  setNewPresetName,
}) => {
  const profiles = [
    { id: 'vocal_air', icon: <Mic2 />, desc: loc.dsp.vocalPreserveDesc },
    { id: 'lofi_tape', icon: <CassetteTape />, desc: loc.dsp.tapeWarmthDesc },
    { id: 'bit_perfect', icon: <Headphones />, desc: loc.dsp.bitPerfectDesc },
    { id: 'nightcore', icon: <Zap />, desc: loc.dsp.nightcoreProfileDesc },
    { id: 'slowed', icon: <Moon />, desc: loc.dsp.slowedProfileDesc },
  ] as const;

  return (
    <Card variant="panel" className="flex flex-col gap-4">
      <SectionHeader icon={<Save />} title={loc.dsp.presetsTitle} />

      <div className="flex gap-2.5">
        <TextField
          aria-label={loc.dsp.presetNamePlaceholder}
          placeholder={loc.dsp.presetNamePlaceholder}
          value={newPresetName}
          onChange={(e) => setNewPresetName(e.target.value)}
          className="flex-1"
        />
        <Button variant="primary" onClick={handleSavePreset}>
          <Save /> {loc.dsp.savePreset}
        </Button>
      </div>

      {presets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <Button key={p.id} size="sm" onClick={() => handleLoadPreset(p)}>
              {p.name}
              <span className="text-xxs font-normal text-fg-muted">
                {p.pitch_semitones > 0 && '+'}
                {p.pitch_semitones} st · {p.tempo_ratio}x
              </span>
            </Button>
          ))}
        </div>
      )}

      <div>
        <h4 className="label-caps mb-2">{loc.dsp.signatureProfiles}</h4>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(55),1fr))] gap-2">
          {profiles.map(({ id, icon, desc }) => (
            <Card key={id} padding="xs" interactive className="relative flex items-center gap-3">
              <IconTile size="sm" tone="neutral" className="[&>svg]:size-4.5">
                {icon}
              </IconTile>
              <div className="min-w-0">
                <div className="text-ui font-bold text-fg">{loc.dsp.signatureProfile[id]}</div>
                <div className="text-xxs text-fg-muted">{desc}</div>
              </div>
              <CardOpenButton label={loc.dsp.signatureProfile[id]} onClick={() => handleApplySignatureProfile(id)} />
            </Card>
          ))}
        </div>
      </div>
    </Card>
  );
};
