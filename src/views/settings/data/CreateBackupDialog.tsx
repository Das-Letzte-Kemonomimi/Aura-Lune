import { useId, useState } from 'react';
import { Button, ModalBody, ModalFooter, ModalHeader, ModalShell, Spinner } from '../../../components/ui';
import { Download } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { BACKUP_PARTS, type BackupPart } from '../../../types/backup';
import { BackupPartList } from './BackupPartList';

export interface CreateBackupDialogProps {
  loc: Translations;
  busy: boolean;
  onClose: () => void;
  onCreate: (parts: BackupPart[]) => void;
}

/** Chooses the parts of a new backup. */
export function CreateBackupDialog({ loc, busy, onClose, onCreate }: CreateBackupDialogProps) {
  const titleId = useId();
  const [selected, setSelected] = useState<ReadonlySet<BackupPart>>(() => new Set(BACKUP_PARTS));

  return (
    <ModalShell onClose={onClose} layer="nested" size="sm" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.backup.createTitle}
        icon={<Download />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      <ModalBody className="flex flex-col gap-3">
        <BackupPartList loc={loc} parts={BACKUP_PARTS} selected={selected} onChange={setSelected} disabled={busy} />
        <p className="text-xs text-fg-muted">{loc.backup.signInsNote}</p>
      </ModalBody>
      <ModalFooter>
        <Button onClick={onClose}>{loc.common.cancel}</Button>
        <Button
          variant="primary"
          disabled={busy || selected.size === 0}
          onClick={() => onCreate(BACKUP_PARTS.filter((part) => selected.has(part)))}
        >
          {busy && <Spinner size="sm" tone="current" />}
          {loc.backup.chooseDestination}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
