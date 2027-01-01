import { useState } from 'react';
import { Callout, SegmentedControl } from '../../../components/ui';
import { AlertTriangle, Upload } from '../../../components/ui/icons';
import type { Language, Translations } from '../../../i18n';
import { BACKUP_PARTS, type BackupPart, type BackupPreview, type RestoreMode } from '../../../types/backup';
import { fmt } from '../../../utils/fmt';
import { intlLocale } from '../../stats/statsFormat';
import { BackupPartList } from './BackupPartList';
import { DataDialog } from './DataDialog';

/** The running app holds these in memory, so it restarts to restore them. */
const NEEDS_RESTART: ReadonlySet<BackupPart> = new Set(['settings', 'sound']);

export interface RestoreBackupDialogProps {
  loc: Translations;
  language: Language;
  preview: BackupPreview;
  busy: boolean;
  onClose: () => void;
  onRestore: (parts: BackupPart[], mode: RestoreMode) => void;
}

/** Shows what a backup holds and restores the chosen parts. */
export function RestoreBackupDialog({ loc, language, preview, busy, onClose, onRestore }: RestoreBackupDialogProps) {
  const { backup: t } = loc;
  const counts = new Map(preview.parts.map(({ part, count }) => [part, count]));
  const available = BACKUP_PARTS.filter((part) => counts.has(part));
  // An empty part has nothing to add, and replacing with it would only delete.
  const unavailable = new Set(available.filter((part) => counts.get(part) === 0));
  const [selected, setSelected] = useState<ReadonlySet<BackupPart>>(
    () => new Set(available.filter((part) => !unavailable.has(part))),
  );
  const [mode, setMode] = useState<RestoreMode>('add');

  const madeOn = preview.created_at > 0
    ? new Date(preview.created_at * 1000).toLocaleString(intlLocale(language), { dateStyle: 'medium', timeStyle: 'short' })
    : null;

  return (
    <DataDialog
      loc={loc}
      title={t.restoreTitle}
      subtitle={madeOn ? fmt(t.madeOn, madeOn, preview.app_version) : t.madeEarlier}
      icon={<Upload />}
      busy={busy}
      isReady={selected.size > 0}
      confirmLabel={mode === 'replace' ? t.replaceAction : t.restoreAction}
      confirmVariant={mode === 'replace' ? 'danger' : 'primary'}
      onClose={onClose}
      onConfirm={() => onRestore(available.filter((part) => selected.has(part)), mode)}
    >
      <BackupPartList
        loc={loc}
        parts={available}
        selected={selected}
        onChange={setSelected}
        unavailable={unavailable}
        counts={counts}
        disabled={busy}
      />
      {[...selected].some((part) => NEEDS_RESTART.has(part)) && (
        <p className="text-xs text-fg-muted">{t.needsRestart}</p>
      )}
      {preview.songs_total > 0 && (
        <p className="text-ui text-fg-secondary">
          {fmt(t.songsFound, preview.songs_matched, preview.songs_total)}
          {preview.songs_matched < preview.songs_total && ` ${t.songsWait}`}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <SegmentedControl
          label={t.mode}
          fullWidth
          value={mode}
          onChange={setMode}
          items={[
            { value: 'add', label: t.modeAdd, disabled: busy },
            { value: 'replace', label: t.modeReplace, disabled: busy },
          ]}
        />
        {mode === 'add' ? (
          <p className="text-xs text-fg-muted">{t.modeAddDesc}</p>
        ) : (
          <Callout tone="danger" icon={<AlertTriangle size={16} />}>{t.modeReplaceWarning}</Callout>
        )}
      </div>
    </DataDialog>
  );
}
