import { useState } from 'react';
import { Button, Callout, ConfirmDialog, SettingRow, SettingsGroup } from '../../../components/ui';
import { Check, Download, Trash2, Upload } from '../../../components/ui/icons';
import { useBackupManager } from '../../../hooks/useBackupManager';
import type { Language, Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { CreateBackupDialog } from './CreateBackupDialog';
import { RestoreBackupDialog } from './RestoreBackupDialog';

export interface BackupGroupProps {
  loc: Translations;
  language: Language;
  showMessage: (msg: string, isError?: boolean) => void;
  onRestored: () => Promise<unknown>;
}

/** Creating a backup file, restoring from one, and the songs that still wait for their data. */
export function BackupGroup({ loc, language, showMessage, onRestored }: BackupGroupProps) {
  const backup = useBackupManager({ loc, showMessage, onRestored });
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);
  const { backup: t } = loc;

  return (
    <>
      <SettingsGroup label={t.title}>
        <SettingRow
          compact
          title={t.createTitle}
          description={t.createDesc}
          control={
            <Button onClick={backup.openCreate} disabled={backup.isBusy}>
              <Download /> {t.create}
            </Button>
          }
        />
        <SettingRow
          compact
          title={t.restoreTitle}
          description={t.restoreDesc}
          control={
            <Button onClick={() => void backup.openBackup()} disabled={backup.isBusy}>
              <Upload /> {t.restore}
            </Button>
          }
        />
        {backup.waitingSongs > 0 && (
          <SettingRow
            compact
            title={fmt(t.waitingTitle, backup.waitingSongs)}
            description={t.waitingDesc}
            control={
              <Button variant="danger" onClick={() => setIsDiscardOpen(true)} disabled={backup.isBusy}>
                <Trash2 /> {t.discard}
              </Button>
            }
          />
        )}
      </SettingsGroup>
      {backup.notice && (
        <Callout tone="green" role="status" icon={<Check size={16} />} className="wrap-anywhere">
          {backup.notice}
        </Callout>
      )}

      {backup.isCreateOpen && (
        <CreateBackupDialog
          loc={loc}
          busy={backup.isBusy}
          onClose={backup.closeCreate}
          onCreate={(parts) => void backup.createBackup(parts)}
        />
      )}
      {backup.preview && (
        <RestoreBackupDialog
          loc={loc}
          language={language}
          preview={backup.preview}
          busy={backup.isBusy}
          onClose={backup.closePreview}
          onRestore={(parts, mode) => void backup.restoreBackup(parts, mode)}
        />
      )}
      <ConfirmDialog
        open={isDiscardOpen}
        onClose={() => setIsDiscardOpen(false)}
        onConfirm={() => {
          setIsDiscardOpen(false);
          void backup.discardWaitingSongs();
        }}
        title={t.discardTitle}
        message={t.discardMessage}
        confirmLabel={t.discard}
        cancelLabel={loc.common.cancel}
        icon={<Trash2 />}
      />
    </>
  );
}
