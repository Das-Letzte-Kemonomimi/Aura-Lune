import React, { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import type { ParametricEqStateDto, ParametricFilterType } from '../../../utils/parametricEqMath';
import { Button, Callout, ModalBody, ModalFooter, TextArea } from '../../ui';
import { Check, Copy } from '../../ui/icons';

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

interface PeqImportExportPaneProps {
  loc: Translations;
  state: ParametricEqStateDto;
  onImport: (state: ParametricEqStateDto) => void;
  /** Back to the chart and the bands. */
  onBack: () => void;
}

/** Takes the place of the chart and the bands while a configuration is copied out or pasted in. */
export const PeqImportExportPane: React.FC<PeqImportExportPaneProps> = ({ loc, state, onImport, onBack }) => {
  const t = loc.parametricEq;
  const [text, setText] = useState(() => apoText(state));
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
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
      setCopyError(null);
    } catch (e: unknown) {
      setCopyError(errorMessage(e));
    }
  };

  const handleImport = async () => {
    setImportError(null);
    setImporting(true);
    try {
      const parsed = await invoke<ParametricEqStateDto>('parse_equalizer_apo_config', { text });
      if (parsed.bands.length === 0) {
        setImportError(t.noBandsError);
        return;
      }
      onImport(parsed);
      onBack();
    } catch (e: unknown) {
      setImportError(errorMessage(e));
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
      <ModalBody>
        <div>
          <TextArea
            autoFocus
            mono
            aria-label={t.importExportTitle}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Preamp: -6.5 dB&#10;Filter 1: ON PK Fc 31 Hz Gain 4.8 dB Q 1.41&#10;Filter 2: ON LSC Fc 105 Hz Gain 3.5 dB Q 0.71"
            className="h-80 resize-none"
            error={importError}
          />
        </div>
        {copyError && <Callout tone="danger">{copyError}</Callout>}
      </ModalBody>

      <ModalFooter className="justify-between">
        <Button onClick={() => void handleCopy()}>
          {copied ? <Check className="text-accent-green" /> : <Copy />}
          {copied ? loc.common.copied : t.copyConfig}
        </Button>
        <div className="flex gap-2">
          <Button onClick={onBack}>{loc.common.back}</Button>
          <Button variant="primary" busy={importing} onClick={() => void handleImport()}>
            {t.applyPasted}
          </Button>
        </div>
      </ModalFooter>
    </>
  );
};
