import React, { useEffect, useId, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import type { ParametricEqStateDto, ParametricFilterType } from '../../../utils/parametricEqMath';
import { Button, ModalBody, ModalFooter, ModalHeader, ModalShell, TextArea } from '../../ui';
import { AlertTriangle, Check, Copy, Upload } from '../../ui/icons';

const COPIED_MS = 2000;
const APO_TYPES = { 'low-shelf': 'LSC', 'high-shelf': 'HSC', peak: 'PK' } as const satisfies Record<ParametricFilterType, string>;

/** The state as an EqualizerAPO configuration. */
function apoText({ preamp_db, bands }: ParametricEqStateDto): string {
  const filters = bands.map(
    (b, i) =>
      `Filter ${i + 1}: ${b.enabled ? 'ON' : 'OFF'} ${APO_TYPES[b.filter_type]} Fc ${b.freq.toFixed(1)} Hz ` +
      `Gain ${b.gain_db.toFixed(1)} dB Q ${b.q.toFixed(2)}\n`,
  );
  return `# EqualizerAPO Parametric EQ configuration from Auralune\nPreamp: ${preamp_db.toFixed(1)} dB\n${filters.join('')}`;
}

interface PeqImportExportDialogProps {
  loc: Translations;
  state: ParametricEqStateDto;
  onImport: (state: ParametricEqStateDto) => void;
  onClose: () => void;
}

export const PeqImportExportDialog: React.FC<PeqImportExportDialogProps> = ({ loc, state, onImport, onClose }) => {
  const t = loc.parametricEq;
  const titleId = useId();
  const [text, setText] = useState(() => apoText(state));
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(apoText(state));
      setCopied(true);
    } catch (e: unknown) {
      console.warn('Failed to copy the EQ preset:', errorMessage(e));
    }
  };

  const handleImport = async () => {
    setError(null);
    try {
      const parsed = await invoke<ParametricEqStateDto>('parse_equalizer_apo_config', { text });
      if (parsed.bands.length === 0) {
        setError(t.noBandsError);
        return;
      }
      onImport(parsed);
      onClose();
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  };

  return (
    <ModalShell onClose={onClose} layer="toolDialog" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.importExportTitle}
        subtitle={t.importExportDesc}
        icon={<Upload size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-3">
        <TextArea
          mono
          aria-label={t.importExportTitle}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Preamp: -6.5 dB&#10;Filter 1: ON PK Fc 31 Hz Gain 4.8 dB Q 1.41&#10;Filter 2: ON LSC Fc 105 Hz Gain 3.5 dB Q 0.71"
          className="h-45 resize-none"
        />
        {error && (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-accent-red">
            <AlertTriangle size={13} />
            {error}
          </div>
        )}
      </ModalBody>

      <ModalFooter className="justify-between">
        <Button onClick={() => void handleCopy()}>
          {copied ? <Check className="text-accent-green" /> : <Copy />}
          {copied ? t.copied : t.copyConfig}
        </Button>
        <div className="flex gap-2">
          <Button onClick={onClose}>{loc.common.cancel}</Button>
          <Button variant="primary" onClick={() => void handleImport()}>
            {t.applyPasted}
          </Button>
        </div>
      </ModalFooter>
    </ModalShell>
  );
};
