import { useState } from 'react';
import { Badge, Button, ConfirmDialog, IconButton, SettingRow, SettingsGroup } from '../../../components/ui';
import { History, Trash2 } from '../../../components/ui/icons';
import type { Language, Translations } from '../../../i18n';
import { BACKUP_PARTS } from '../../../types/backup';
import type { ResetTarget, SafetyCopy, SafetyCopyReason } from '../../../types/maintenance';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { intlLocale } from '../../stats/statsFormat';
import { resetText } from './resetText';

export interface SafetyCopiesGroupProps {
  loc: Translations;
  language: Language;
  /** `null` while they are looked for. */
  copies: readonly SafetyCopy[] | null;
  busy: boolean;
  onRestore: (fileName: string) => Promise<boolean>;
  onDelete: (fileName: string) => Promise<boolean>;
}

const RESET_TARGETS: readonly ResetTarget[] = [...BACKUP_PARTS, 'everything'];

function reasonText(reason: SafetyCopyReason, loc: Translations): string {
  const { reasons } = loc.maintenance;
  const target = RESET_TARGETS.find((name) => reason === `reset_${name}`);
  return target ? fmt(reasons.reset, resetText(target, loc).title) : ((reasons as Partial<Record<SafetyCopyReason, string>>)[reason] ?? reasons.unknown);
}

/** The copies of all data that resets and restores leave behind, to go back to or delete. */
export function SafetyCopiesGroup({ loc, language, copies, busy, onRestore, onDelete }: SafetyCopiesGroupProps) {
  const [asking, setAsking] = useState<{ copy: SafetyCopy; action: 'restore' | 'delete' } | null>(null);
  const { maintenance: t } = loc;
  const dateOf = (copy: SafetyCopy) =>
    new Date(copy.created_at * 1000).toLocaleString(intlLocale(language), { dateStyle: 'medium', timeStyle: 'short' });

  const confirm = async () => {
    if (!asking) return;
    const { copy, action } = asking;
    if (await (action === 'restore' ? onRestore : onDelete)(copy.file_name)) setAsking(null);
  };

  const question = ({ copy, action }: NonNullable<typeof asking>) => {
    if (action === 'restore') return fmt(t.copyRestoreMessage, dateOf(copy));
    return copy.damaged ? t.copyDamagedDesc : fmt(t.copyDeleteMessage, dateOf(copy));
  };

  return (
    <>
      <SettingsGroup label={t.copiesTitle}>
        <p className="px-4 py-3 text-xs text-fg-muted">{copies?.length === 0 ? t.copiesEmpty : t.copiesDesc}</p>
        {copies?.map((copy) => (
          <SettingRow
            key={copy.file_name}
            compact
            title={
              <span className="flex flex-wrap items-center gap-2">
                {dateOf(copy)}
                {copy.damaged && <Badge tone="amber">{t.copyDamaged}</Badge>}
              </span>
            }
            description={
              <>
                {`${reasonText(copy.reason, loc)} · ${formatBytes(copy.size_bytes)}`}
                {copy.damaged && <span className="block">{t.copyDamagedDesc}</span>}
              </>
            }
            control={
              <div className="flex items-center gap-2">
                {!copy.damaged && (
                  <Button disabled={busy} onClick={() => setAsking({ copy, action: 'restore' })}>
                    <History /> {t.copyRestore}
                  </Button>
                )}
                <IconButton
                  label={t.copyDelete}
                  disabled={busy}
                  onClick={() => setAsking({ copy, action: 'delete' })}
                >
                  <Trash2 />
                </IconButton>
              </div>
            }
          />
        ))}
      </SettingsGroup>
      <ConfirmDialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        onConfirm={() => void confirm()}
        busy={busy}
        title={asking?.action === 'restore' ? t.copyRestoreTitle : t.copyDeleteTitle}
        message={asking && question(asking)}
        confirmLabel={asking?.action === 'restore' ? t.copyRestoreConfirm : t.copyDelete}
        cancelLabel={loc.common.cancel}
        icon={asking?.action === 'restore' ? <History /> : <Trash2 />}
      />
    </>
  );
}
