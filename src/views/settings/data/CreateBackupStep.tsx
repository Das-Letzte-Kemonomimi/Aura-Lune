import { useState } from 'react';
import type { Translations } from '../../../i18n';
import { BACKUP_PARTS, type BackupPart } from '../../../types/backup';
import { BackupPartList } from './BackupPartList';
import { DataStep } from './DataStep';

export interface CreateBackupStepProps {
  loc: Translations;
  busy: boolean;
  onBack: () => void;
  onCreate: (parts: BackupPart[]) => void;
}

/** Chooses the parts of a new backup. */
export function CreateBackupStep({ loc, busy, onBack, onCreate }: CreateBackupStepProps) {
  const [selected, setSelected] = useState<ReadonlySet<BackupPart>>(() => new Set(BACKUP_PARTS));

  return (
    <DataStep
      loc={loc}
      title={loc.backup.createTitle}
      busy={busy}
      isReady={selected.size > 0}
      confirmLabel={loc.backup.chooseDestination}
      onBack={onBack}
      onConfirm={() => onCreate(BACKUP_PARTS.filter((part) => selected.has(part)))}
    >
      <BackupPartList loc={loc} parts={BACKUP_PARTS} selected={selected} onChange={setSelected} disabled={busy} />
      <p className="text-xs text-fg-muted">{loc.backup.signInsNote}</p>
    </DataStep>
  );
}
