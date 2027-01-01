import { useState } from 'react';
import { Download } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { BACKUP_PARTS, type BackupPart } from '../../../types/backup';
import { BackupPartList } from './BackupPartList';
import { DataDialog } from './DataDialog';

export interface CreateBackupDialogProps {
  loc: Translations;
  busy: boolean;
  onClose: () => void;
  onCreate: (parts: BackupPart[]) => void;
}

/** Chooses the parts of a new backup. */
export function CreateBackupDialog({ loc, busy, onClose, onCreate }: CreateBackupDialogProps) {
  const [selected, setSelected] = useState<ReadonlySet<BackupPart>>(() => new Set(BACKUP_PARTS));

  return (
    <DataDialog
      loc={loc}
      title={loc.backup.createTitle}
      icon={<Download />}
      busy={busy}
      isReady={selected.size > 0}
      confirmLabel={loc.backup.chooseDestination}
      onClose={onClose}
      onConfirm={() => onCreate(BACKUP_PARTS.filter((part) => selected.has(part)))}
    >
      <BackupPartList loc={loc} parts={BACKUP_PARTS} selected={selected} onChange={setSelected} disabled={busy} />
      <p className="text-xs text-fg-muted">{loc.backup.signInsNote}</p>
    </DataDialog>
  );
}
