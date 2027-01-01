import { Badge, ConfirmButton, SettingRow, SettingsGroup } from '../../../components/ui';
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
  const { maintenance: t } = loc;
  const dateOf = (copy: SafetyCopy) =>
    new Date(copy.created_at * 1000).toLocaleString(intlLocale(language), { dateStyle: 'medium', timeStyle: 'short' });

  return (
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
                <ConfirmButton
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  question={fmt(t.copyRestoreMessage, dateOf(copy))}
                  confirmLabel={t.copyRestoreConfirm}
                  cancelLabel={loc.common.cancel}
                  onConfirm={() => onRestore(copy.file_name)}
                >
                  <History /> {t.copyRestore}
                </ConfirmButton>
              )}
              <ConfirmButton
                iconLabel={t.copyDelete}
                disabled={busy}
                question={copy.damaged ? t.copyDamagedDesc : fmt(t.copyDeleteMessage, dateOf(copy))}
                confirmLabel={t.copyDelete}
                cancelLabel={loc.common.cancel}
                onConfirm={() => onDelete(copy.file_name)}
              >
                <Trash2 />
              </ConfirmButton>
            </div>
          }
        />
      ))}
    </SettingsGroup>
  );
}
