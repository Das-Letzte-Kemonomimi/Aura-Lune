import { useId, useState } from 'react';
import { Button, Checkbox, ModalBody, ModalFooter, ModalHeader, ModalShell, Spinner } from '../../../components/ui';
import { Activity } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { ANALYSIS_KINDS, type AnalysisKind } from '../../../types/maintenance';

export interface RedoAnalysisDialogProps {
  loc: Translations;
  busy: boolean;
  onClose: () => void;
  onConfirm: (kinds: AnalysisKind[]) => void;
}

/** Asks which results to forget. */
export function RedoAnalysisDialog({ loc, busy, onClose, onConfirm }: RedoAnalysisDialogProps) {
  const titleId = useId();
  const [chosen, setChosen] = useState<readonly AnalysisKind[]>([]);
  const { repair: t } = loc;

  const toggle = (kind: AnalysisKind) =>
    setChosen((now) => (now.includes(kind) ? now.filter((other) => other !== kind) : [...now, kind]));

  return (
    <ModalShell onClose={onClose} layer="nested" size="sm" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.redoTitle}
        icon={<Activity />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      <ModalBody className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          {ANALYSIS_KINDS.map((kind) => (
            <Checkbox
              key={kind}
              checked={chosen.includes(kind)}
              onChange={() => toggle(kind)}
              disabled={busy}
              label={t.kinds[kind]}
            />
          ))}
        </div>
        <p className="text-xs text-fg-muted">{t.redoNote}</p>
      </ModalBody>
      <ModalFooter>
        <Button onClick={onClose}>{loc.common.cancel}</Button>
        <Button
          variant="primary"
          disabled={busy || chosen.length === 0}
          onClick={() => onConfirm(ANALYSIS_KINDS.filter((kind) => chosen.includes(kind)))}
        >
          {busy && <Spinner size="sm" tone="current" />}
          {t.redoAction}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
