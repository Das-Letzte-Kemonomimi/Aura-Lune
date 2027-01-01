import { useState } from 'react';
import { Callout, Checkbox } from '../../../components/ui';
import { AlertTriangle } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { ResetAction } from '../../../types/maintenance';
import { resetText } from './resetText';
import { DataStep } from './DataStep';

/** The running app holds these in memory, so it restarts to empty them. */
const NEEDS_RESTART: ReadonlySet<ResetAction> = new Set(['settings', 'sound', 'everything']);

export interface ResetStepProps {
  loc: Translations;
  action: ResetAction;
  busy: boolean;
  isLibraryBusy: boolean;
  onBack: () => void;
  onConfirm: (backupFirst: boolean) => void;
}

/** Says what a reset removes and keeps, and offers a backup before it. */
export function ResetStep({ loc, action, busy, isLibraryBusy, onBack, onConfirm }: ResetStepProps) {
  const [backupFirst, setBackupFirst] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const { maintenance: t } = loc;
  const { heading, desc, stays } = resetText(action, loc);
  const isEverything = action === 'everything';

  return (
    <DataStep
      loc={loc}
      title={heading}
      busy={busy}
      isReady={!isLibraryBusy && (!isEverything || understood)}
      confirmLabel={heading}
      confirmVariant="danger"
      onBack={onBack}
      onConfirm={() => onConfirm(backupFirst)}
    >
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
        <Callout tone="danger" icon={<AlertTriangle />}>{t.everythingWarning}</Callout>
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
    </DataStep>
  );
}
