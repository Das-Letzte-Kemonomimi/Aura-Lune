import React, { useId, useState } from 'react';
import { ToggleSwitch } from '../common/ToggleSwitch';
import { Badge, Button, ModalHeader, ModalShell } from '../ui';
import { RotateCcw, Sliders, Upload } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { PeqBandRack } from './parametric-eq/PeqBandRack';
import { PeqImportExportDialog } from './parametric-eq/PeqImportExportDialog';
import { PeqPresetBar } from './parametric-eq/PeqPresetBar';
import { PeqResponseChart } from './parametric-eq/PeqResponseChart';
import { usePeqState } from './parametric-eq/usePeqState';

interface ParametricEqModalProps {
  onClose: () => void;
  currentLang?: Language;
}

export const ParametricEqModal: React.FC<ParametricEqModalProps> = ({ onClose, currentLang = 'pl' }) => {
  const titleId = useId();
  const loc = getTranslations(currentLang);
  const t = loc.parametricEq;
  const peq = usePeqState();
  const { state } = peq;
  const [pickedBandId, setPickedBandId] = useState<string | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  // The picked band may be gone: deleted, or replaced by a preset.
  const selectedBandId = (state.bands.find((band) => band.id === pickedBandId) ?? state.bands.at(0))?.id ?? null;

  const handleSelectPreset = (presetId: string) => {
    const preset = peq.presets.find((p) => p.id === presetId);
    if (preset) peq.change({ ...preset.state, enabled: true }, presetId);
  };

  const handleAddBand = () => {
    const id = `band-${Date.now().toString(36)}`;
    peq.addBand({ id, filter_type: 'peak', freq: 1000, gain_db: 3, q: 1.414, enabled: true });
    setPickedBandId(id);
  };

  return (
    <>
      <ModalShell onClose={onClose} layer="tool" size="3xl" labelledBy={titleId}>
        <ModalHeader
          titleId={titleId}
          title={t.title}
          subtitle={t.subtitle}
          icon={<Sliders size={20} />}
          onClose={onClose}
          closeLabel={loc.common.close}
          actions={
            <>
              {/* On / Bypass: the badge is the visible state, the switch names the action */}
              <Badge tone={state.enabled ? 'green' : 'neutral'} className="uppercase">
                {state.enabled ? t.enabled : t.bypass}
              </Badge>
              <ToggleSwitch checked={state.enabled} onChange={peq.toggle} label={t.enabled} />
              <Button size="sm" onClick={peq.resetFlat} title={t.resetAllBands}>
                <RotateCcw /> {t.resetFlat}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setIsImportOpen(true)}>
                <Upload /> {t.importExportBtn}
              </Button>
            </>
          }
        />

        <div className="min-h-0 flex-1 overflow-y-auto">
          <PeqPresetBar
            loc={loc}
            state={state}
            presets={peq.presets}
            selectedPresetId={peq.presetId}
            onSelectPreset={handleSelectPreset}
            onPreampChange={peq.setPreamp}
          />
          <PeqResponseChart
            loc={loc}
            state={state}
            selectedBandId={selectedBandId}
            onSelectBand={setPickedBandId}
            onDragBand={peq.updateBand}
            onDragEnd={peq.flush}
          />
          <PeqBandRack
            loc={loc}
            bands={state.bands}
            selectedBandId={selectedBandId}
            onSelectBand={setPickedBandId}
            onAddBand={handleAddBand}
            onUpdateBand={peq.updateBand}
            onDeleteBand={peq.deleteBand}
          />
        </div>
      </ModalShell>

      {isImportOpen && (
        <PeqImportExportDialog loc={loc} state={state} onImport={peq.change} onClose={() => setIsImportOpen(false)} />
      )}
    </>
  );
};
