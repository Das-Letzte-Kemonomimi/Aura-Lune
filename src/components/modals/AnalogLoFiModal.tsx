import React, { useEffect, useEffectEvent, useId, useState } from 'react';
import { Sparkles, Disc, CassetteTape, Play, Square, Waves } from '../ui/icons';
import { vinylSimulator, type VinylSimConfig } from '../../utils/vinylSimulator';
import { type Language, type Translations, getTranslations } from '../../i18n';
import {
  Button,
  Card,
  Chip,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  OptionCard,
  SettingRow,
  SliderRow,
  ToggleCard,
} from '../ui';
import { ToggleSwitch } from '../common/ToggleSwitch';

/** The two simulated media. */
const MEDIA = [
  { mode: 'vinyl', desc: 'vinylDesc', icon: <Disc size={20} /> },
  { mode: 'tape', desc: 'tapeDesc', icon: <CassetteTape size={20} /> },
] as const satisfies readonly { mode: VinylSimConfig['mode']; desc: keyof Translations['analogLoFi']; icon: React.ReactNode }[];

export interface AnalogLoFiModalProps {
  onClose: () => void;
  isPlaying?: boolean;
  currentLang?: Language;
}

export const AnalogLoFiModal: React.FC<AnalogLoFiModalProps> = ({
  onClose,
  isPlaying = false,
  currentLang = 'en',
}) => {
  const t = getTranslations(currentLang);
  const [config, setConfig] = useState(() => vinylSimulator.getConfig());
  const [previewActive, setPreviewActive] = useState(false);
  const titleId = useId();

  useEffect(() => vinylSimulator.subscribe(setConfig), []);

  // The preview plays the noise as if music were on. Stopping it, or closing the dialog, goes back to the real state.
  const followPlayback = useEffectEvent(() => vinylSimulator.setPlaybackState(isPlaying));
  useEffect(() => {
    if (!previewActive) return;
    vinylSimulator.setPlaybackState(true);
    return () => followPlayback();
  }, [previewActive]);

  const presets = [
    { label: t.analogLoFi.presetSubtle, value: 0.12 },
    { label: t.analogLoFi.presetVintage, value: 0.25 },
    { label: t.analogLoFi.presetLofi, value: 0.50 },
    { label: t.analogLoFi.presetDeep, value: 0.80 },
  ];

  return (
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.analogLoFi.title}
        subtitle={t.analogLoFi.subtitle}
        icon={<Sparkles size={20} />}
        onClose={onClose}
        closeLabel={t.common.close}
      />

      <ModalBody>
        <ToggleCard
          icon={<Waves />}
          tone="cyan"
          title={t.analogLoFi.power}
          description={t.analogLoFi.desc}
          checked={config.enabled}
          onChange={(on) => vinylSimulator.setEnabled(on)}
        />

        {/* Medium: vinyl or tape */}
        <div role="group" aria-labelledby={`${titleId}-medium`}>
          <h3 id={`${titleId}-medium`} className="label-caps mb-2.5">
            {t.analogLoFi.mediumLabel}
          </h3>
          <div className="grid grid-cols-2 gap-3">
            {MEDIA.map((m) => (
              <OptionCard key={m.mode} pressed={config.mode === m.mode} onClick={() => vinylSimulator.setMode(m.mode)}>
                <span className="flex items-center gap-2 text-md font-bold">
                  {m.icon}
                  {t.analogLoFi[m.mode]}
                </span>
                <span className="text-xs leading-snug text-fg-secondary">{t.analogLoFi[m.desc]}</span>
              </OptionCard>
            ))}
          </div>
        </div>

        <Card padding="sm" className="flex flex-col gap-3">
          <SliderRow
            label={t.analogLoFi.noiseIntensity}
            min={0}
            max={1}
            step={0.01}
            value={config.intensity}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => vinylSimulator.setIntensity(v)}
          />
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Chip
                key={preset.label}
                pressed={Math.abs(config.intensity - preset.value) < 0.03}
                onClick={() => vinylSimulator.setIntensity(preset.value)}
                className="flex-1"
              >
                {preset.label} ({Math.round(preset.value * 100)}%)
              </Chip>
            ))}
          </div>
        </Card>

        {/* Follow playback */}
        <Card padding="none" className="px-4">
          <SettingRow
            title={t.analogLoFi.autoSyncLabel}
            description={t.analogLoFi.autoSyncDesc}
            control={
              <ToggleSwitch
                checked={config.autoSync}
                onChange={(on) => vinylSimulator.setAutoSync(on)}
                label={t.analogLoFi.autoSyncLabel}
              />
            }
          />
        </Card>
      </ModalBody>

      {/* Lets the noise be heard while nothing plays */}
      <ModalFooter>
        <Button disabled={!config.enabled && !previewActive} onClick={() => setPreviewActive(!previewActive)}>
          {previewActive ? <Square /> : <Play />}
          {previewActive ? t.analogLoFi.stopPreview : t.analogLoFi.testPreview}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
