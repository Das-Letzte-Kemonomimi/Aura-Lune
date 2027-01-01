import { Button, Callout, ConfirmButton, SettingRow, SettingsGroup } from '../../../components/ui';
import { Check, Download, Upload } from '../../../components/ui/icons';
import type { UseBackupManagerReturn } from '../../../hooks/useBackupManager';
import { useRunningAction } from '../../../hooks/useRunningAction';
import type { Language, Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { CreateBackupStep } from './CreateBackupStep';
import { RestoreBackupStep } from './RestoreBackupStep';

export interface BackupGroupProps {
  loc: Translations;
  language: Language;
  /** An action of the page is running. */
  busy: boolean;
  backup: UseBackupManagerReturn;
}

/** Creating a backup file, restoring from one, and the songs that still wait for their data. */
export function BackupGroup({ loc, language, busy, backup }: BackupGroupProps) {
  const { run, buttonState } = useRunningAction<'open'>(busy);
  const { backup: t } = loc;

  return (
    <>
      <SettingsGroup label={t.title}>
        <SettingRow
          compact
          title={t.createTitle}
          description={t.createDesc}
          control={
            <Button size="sm" onClick={backup.openCreate} disabled={busy}>
              <Download /> {t.create}
            </Button>
          }
        />
        <SettingRow
          compact
          title={t.restoreTitle}
          description={t.restoreDesc}
          control={
            <Button size="sm" onClick={() => void run('open', backup.openBackup)} {...buttonState('open')}>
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
              <ConfirmButton
                size="sm"
                disabled={busy}
                question={t.discardMessage}
                confirmLabel={t.discardConfirm}
                cancelLabel={loc.common.cancel}
                onConfirm={backup.discardWaitingSongs}
              >
                {t.discard}
              </ConfirmButton>
            }
          />
        )}
      </SettingsGroup>
      {backup.notice && (
        <Callout tone="green" role="status" icon={<Check />} className="wrap-anywhere">
          {backup.notice}
        </Callout>
      )}

      {backup.isCreateOpen && (
        <CreateBackupStep
          loc={loc}
          busy={busy}
          onBack={backup.closeCreate}
          onCreate={(parts) => void backup.createBackup(parts)}
        />
      )}
      {backup.preview && (
        <RestoreBackupStep
          loc={loc}
          language={language}
          preview={backup.preview}
          busy={busy}
          onBack={backup.closePreview}
          onRestore={(parts, mode) => void backup.restoreBackup(parts, mode)}
        />
      )}
    </>
  );
}
