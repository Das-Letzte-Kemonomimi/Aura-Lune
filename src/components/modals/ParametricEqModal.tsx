import React, { useId, useState } from 'react';
import { ToggleSwitch } from '../common/ToggleSwitch';
import { Button, Callout, ModalHeader, ModalShell } from '../ui';
import { RotateCcw, Sliders, Upload } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { PeqBandRack } from './parametric-eq/PeqBandRack';
import { PeqImportExportPane } from './parametric-eq/PeqImportExportPane';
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
  /** `null` until the import and export pane was opened for the first time. */
  const [isImportOpen, setIsImportOpen] = useState<boolean | null>(null);
  const closeImport = () => setIsImportOpen(false);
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
    <ModalShell onClose={isImportOpen ? closeImport : onClose} layer="tool" size="3xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={isImportOpen ? t.importExportTitle : t.title}
        subtitle={isImportOpen ? t.importExportDesc : t.subtitle}
        icon={isImportOpen ? <Upload size={20} /> : <Sliders size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
        actions={
          !isImportOpen && (
            <>
              <ToggleSwitch checked={state.enabled} onChange={peq.toggle} label={t.enabled} />
              <Button size="sm" onClick={peq.resetFlat} title={t.resetAllBands}>
                <RotateCcw /> {t.resetFlat}
              </Button>
              {/* Coming back from the pane, the focus returns to the button that opened it. */}
              <Button size="sm" autoFocus={isImportOpen === false} onClick={() => setIsImportOpen(true)}>
                <Upload /> {t.importExportBtn}
              </Button>
            </>
          )
        }
      />

      {isImportOpen ? (
        <PeqImportExportPane loc={loc} state={state} onImport={peq.change} onBack={closeImport} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {peq.error && (
            <Callout tone="danger" className="mx-6 my-3">
              {peq.error}
            </Callout>
          )}
          <PeqPresetBar
            loc={loc}
            state={state}
            presets={peq.presets}
            selectedPresetId={peq.presetId}
            onSelectPreset={handleSelectPreset}
            onPreampChange={peq.setPreamp}
          />
          <PeqResponseChart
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
      )}
    </ModalShell>
  );
};
