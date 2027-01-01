import { useState } from 'react';
import { Checkbox } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { ANALYSIS_KINDS, type AnalysisKind } from '../../../types/maintenance';
import { DataStep } from './DataStep';

export interface RedoAnalysisStepProps {
  loc: Translations;
  busy: boolean;
  isLibraryBusy: boolean;
  onBack: () => void;
  onConfirm: (kinds: AnalysisKind[]) => void;
}

/** Asks which results to forget. */
export function RedoAnalysisStep({ loc, busy, isLibraryBusy, onBack, onConfirm }: RedoAnalysisStepProps) {
  const [chosen, setChosen] = useState<readonly AnalysisKind[]>([]);
  const { repair: t } = loc;

  return (
    <DataStep
      loc={loc}
      title={t.redoTitle}
      busy={busy}
      isReady={!isLibraryBusy && chosen.length > 0}
      confirmLabel={t.redoTitle}
      onBack={onBack}
      onConfirm={() => onConfirm(ANALYSIS_KINDS.filter((kind) => chosen.includes(kind)))}
    >
      <div className="flex flex-col gap-1">
        {ANALYSIS_KINDS.map((kind) => (
          <Checkbox
            key={kind}
            checked={chosen.includes(kind)}
            onChange={(e) =>
              setChosen(e.target.checked ? [...chosen, kind] : chosen.filter((other) => other !== kind))
            }
            disabled={busy}
            label={t.kinds[kind]}
          />
        ))}
      </div>
      <p className="text-xs text-fg-muted">{t.redoNote}</p>
    </DataStep>
  );
}
