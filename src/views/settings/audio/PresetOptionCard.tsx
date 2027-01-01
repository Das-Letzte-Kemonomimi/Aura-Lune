import type React from 'react';
import { RotateCcw } from '../../../components/ui/icons';
import { Button, Chip, SettingRow } from '../../../components/ui';

export interface ValuePreset {
  label: string;
  value: number;
}

export interface PresetOptionCardProps {
  title: string;
  description: string;
  value: number;
  defaultValue: number;
  /** Text and tooltip of the reset button. */
  resetLabel: string;
  resetTitle: string;
  presets: readonly ValuePreset[];
  onChange: (value: number) => void;
  /** Extra controls between the title and the presets (a slider). */
  children?: React.ReactNode;
  /** Content placed at the end of the preset row (a custom-value field). */
  presetsEnd?: React.ReactNode;
}

/**
 * A numeric engine setting with quick presets and a reset to its default (output buffer, DSP
 * block size), as one row of a `SettingsGroup`.
 */
export function PresetOptionCard({
  title,
  description,
  value,
  defaultValue,
  resetLabel,
  resetTitle,
  presets,
  onChange,
  children,
  presetsEnd,
}: PresetOptionCardProps) {
  return (
    <SettingRow
      compact
      title={title}
      description={description}
      control={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange(defaultValue)}
          disabled={value === defaultValue}
          title={resetTitle}
        >
          <RotateCcw /> {resetLabel}
        </Button>
      }
    >
      {children && <div className="mb-3">{children}</div>}
      <div className="flex flex-wrap items-center gap-1.5">
        {presets.map((preset) => (
          <Chip
            key={preset.value}
            size="xs"
            pressed={value === preset.value}
            onClick={() => onChange(preset.value)}
          >
            {preset.label}
          </Chip>
        ))}
        {presetsEnd && <div className="ml-auto flex items-center gap-1.5">{presetsEnd}</div>}
      </div>
    </SettingRow>
  );
}
