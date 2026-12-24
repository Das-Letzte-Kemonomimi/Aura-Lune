import { useId, useState } from 'react';
import {
  Button,
  Callout,
  Checkbox,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  Spinner,
} from '../../../components/ui';
import { AlertTriangle, RotateCcw } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { ResetAction } from '../../../types/maintenance';
import { resetText } from './resetText';

/** The running app holds these in memory, so it restarts to empty them. */
const NEEDS_RESTART: ReadonlySet<ResetAction> = new Set(['settings', 'sound', 'everything']);

export interface ResetDialogProps {
  loc: Translations;
  action: ResetAction;
  busy: boolean;
  onClose: () => void;
  onConfirm: (backupFirst: boolean) => void;
}

/** Says what a reset removes and keeps, and offers a backup before it. */
export function ResetDialog({ loc, action, busy, onClose, onConfirm }: ResetDialogProps) {
  const titleId = useId();
  const [backupFirst, setBackupFirst] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const { maintenance: t } = loc;
  const { heading, desc, stays } = resetText(action, loc);
  const isEverything = action === 'everything';

  return (
    <ModalShell onClose={onClose} layer="nested" size="sm" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={heading}
        icon={<RotateCcw />}
        tone="red"
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      <ModalBody className="flex flex-col gap-4">
        <dl className="flex flex-col gap-3 text-ui">
          <div>
            <dt className="font-semibold text-fg">{action === 'rebuild' ? t.whatHappens : t.whatGoes}</dt>
            <dd className="text-fg-secondary">{desc}</dd>
          </div>
          <div>
            <dt className="font-semibold text-fg">{t.whatStays}</dt>
            <dd className="text-fg-secondary">{stays}</dd>
          </div>
        </dl>
        <p className="text-xs text-fg-muted">
          {t.copyNote} {NEEDS_RESTART.has(action) && t.restartNote}
        </p>
        {isEverything && (
          <Callout tone="danger" icon={<AlertTriangle size={16} />}>{t.everythingWarning}</Callout>
        )}
        <div className="flex flex-col gap-1">
          <Checkbox
            checked={backupFirst}
            onChange={() => setBackupFirst((on) => !on)}
            disabled={busy}
            label={t.backupFirst}
          />
          {isEverything && (
            <Checkbox
              checked={understood}
              onChange={() => setUnderstood((on) => !on)}
              disabled={busy}
              label={t.understand}
            />
          )}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button onClick={onClose}>{loc.common.cancel}</Button>
        <Button
          variant="danger"
          disabled={busy || (isEverything && !understood)}
          onClick={() => onConfirm(backupFirst)}
        >
          {busy && <Spinner size="sm" tone="current" />}
          {action === 'rebuild' ? t.rebuildTitle : t.resetAction}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
