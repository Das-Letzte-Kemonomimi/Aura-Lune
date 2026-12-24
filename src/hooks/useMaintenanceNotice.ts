import { useEffect } from 'react';
import type { Translations } from '../i18n';
import { takeUnreadResult } from '../state/maintenanceResult';
import { requestOpenSettings } from '../state/settingsNavigation';
import type { MaintenanceResult } from '../types/maintenance';
import { fmt } from '../utils/fmt';
import { describeRestore } from './useBackupManager';
import type { ShowMessage } from './useToasts';

/** The name of what a reset empties. */
export function resetTargetTitle(target: keyof Translations['backup']['parts'] | 'everything', loc: Translations): string {
  return target === 'everything' ? loc.maintenance.everythingTitle : loc.backup.parts[target].title;
}

function describe({ job, error, summary }: MaintenanceResult, loc: Translations): string {
  const { maintenance: t, backup } = loc;
  if (error) return fmt(t.failed, error);
  if (job.job === 'reset') return fmt(t.resetDone, resetTargetTitle(job.target, loc));
  if (job.job === 'restore_copy') return t.copyRestored;
  return summary ? describeRestore(summary, backup) : backup.restored;
}

/**
 * Says what a reset or restore did while the app restarted. `ready`: the splash is gone and the
 * listener's language is loaded.
 */
export function useMaintenanceNotice(showMessage: ShowMessage, loc: Translations, ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const result = takeUnreadResult();
    if (!result) return;
    showMessage(describe(result, loc), result.error !== null, {
      label: loc.maintenance.openPage,
      onClick: () => requestOpenSettings('data'),
    });
  }, [loc, ready, showMessage]);
}
