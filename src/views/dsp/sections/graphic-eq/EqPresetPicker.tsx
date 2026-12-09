import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from '../../../../components/ui/icons';
import { Button, OptionCard, Popover } from '../../../../components/ui';
import type { Translations } from '../../../../i18n';
import type { EqualizerPreset } from '../../../../types/equalizer';
import { cn } from '../../../../utils/cn';
import { presetLabel } from '../../../../utils/dspPresetLabels';
import { groupEqPresets } from '../../../../utils/eqPresetGroups';
import { EqMiniCurve } from '../../../../components/eq/EqMiniCurve';

export interface EqPresetPickerProps {
  loc: Translations;
  presets: readonly EqualizerPreset[];
  /** Id of the active preset: a listed id, the `custom` sentinel, or an unknown id. */
  selectedId: string;
  /** Current band gains: they draw the trigger thumbnail and the "custom" card. */
  currentBands: readonly number[];
  onSelect: (presetId: string) => void;
}

interface GalleryBodyProps extends Omit<EqPresetPickerProps, 'currentBands'> {
  isCustom: boolean;
  currentBands: readonly number[];
  onPicked: () => void;
}

const GalleryBody: React.FC<GalleryBodyProps> = ({ loc, presets, selectedId, isCustom, currentBands, onSelect, onPicked }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupEqPresets(presets), [presets]);

  // Land on the active card so the keyboard starts where the user is.
  useEffect(() => {
    rootRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }, []);

  const pick = (id: string) => {
    onSelect(id);
    onPicked();
  };

  return (
    <div ref={rootRef} className="flex flex-col gap-4 p-2" data-testid="eq-preset-gallery">
      {isCustom && (
        <section aria-label={loc.dsp.eqPreset.custom}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            <OptionCard pressed className="gap-1.5 p-2" onClick={onPicked}>
              <EqMiniCurve bands={currentBands} />
              <span className="w-full truncate text-xs font-semibold">{loc.dsp.eqPreset.custom}</span>
            </OptionCard>
          </div>
        </section>
      )}
      {groups.map((group) => {
        const heading = loc.dsp.eqPresetCategory[group.category];
        return (
          <section key={group.category} aria-label={heading}>
            <div aria-hidden="true" className="label-caps mb-1.5 px-1">
              {heading}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {group.presets.map((preset) => {
                const name = presetLabel(loc, 'eq', preset.id, preset.name);
                return (
                  <OptionCard
                    key={preset.id}
                    pressed={preset.id === selectedId}
                    className="gap-1.5 p-2"
                    title={name}
                    onClick={() => pick(preset.id)}
                  >
                    <EqMiniCurve bands={preset.bands} />
                    <span className="w-full truncate text-xs font-semibold">{name}</span>
                  </OptionCard>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
};

/** Preset button showing the active curve; opens a gallery of categorized cards with curve thumbnails. */
export const EqPresetPicker: React.FC<EqPresetPickerProps> = ({ loc, presets, selectedId, currentBands, onSelect }) => {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  const active = presets.find((p) => p.id === selectedId);
  // Sliders moved by hand leave the "custom" sentinel id, which is not in the list.
  const isCustom = !active && Boolean(selectedId);
  const selectedLabel = presetLabel(loc, 'eq', selectedId, active?.name ?? selectedId);

  return (
    <Popover
      open={open}
      onClose={close}
      role="dialog"
      label={loc.dsp.eqPresets}
      className="max-h-96 w-[min(44rem,90vw)] overflow-y-auto"
      trigger={
        <Button
          size="sm"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${loc.dsp.eqPresets}: ${selectedLabel}`}
          title={loc.dsp.eqPresets}
          onClick={() => setOpen((value) => !value)}
          className="gap-2"
        >
          <span className="w-10">
            <EqMiniCurve bands={currentBands} className="h-5" />
          </span>
          {selectedLabel}
          <ChevronDown className={cn('text-fg-muted motion-safe:transition-transform motion-safe:duration-200', open && 'rotate-180')} />
        </Button>
      }
    >
      <GalleryBody
        loc={loc}
        presets={presets}
        selectedId={selectedId}
        isCustom={isCustom}
        currentBands={currentBands}
        onSelect={onSelect}
        onPicked={close}
      />
    </Popover>
  );
};
