import { useState } from 'react';
import { Checkbox } from '../../../components/ui';
import { Activity } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { ANALYSIS_KINDS, type AnalysisKind } from '../../../types/maintenance';
import { DataDialog } from './DataDialog';

export interface RedoAnalysisDialogProps {
  loc: Translations;
  busy: boolean;
  onClose: () => void;
  onConfirm: (kinds: AnalysisKind[]) => void;
}

/** Asks which results to forget. */
export function RedoAnalysisDialog({ loc, busy, onClose, onConfirm }: RedoAnalysisDialogProps) {
  const [chosen, setChosen] = useState<readonly AnalysisKind[]>([]);
  const { repair: t } = loc;

  return (
    <DataDialog
      loc={loc}
      title={t.redoTitle}
      icon={<Activity />}
      busy={busy}
      isReady={chosen.length > 0}
      confirmLabel={t.redoAction}
      onClose={onClose}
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
    </DataDialog>
  );
}
