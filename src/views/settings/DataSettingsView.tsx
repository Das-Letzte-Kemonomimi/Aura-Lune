import { useCallback } from 'react';
import { Callout } from '../../components/ui';
import { Check, Save } from '../../components/ui/icons';
import { useBackupManager } from '../../hooks/useBackupManager';
import { useMaintenanceManager } from '../../hooks/useMaintenanceManager';
import { useRepairTools } from '../../hooks/useRepairTools';
import type { Language, Translations } from '../../i18n';
import type { LibraryRefreshProgress } from '../../types/library';
import { LibraryRefreshPanel } from '../library/sections/LibraryRefreshPanel';
import { BackupGroup } from './data/BackupGroup';
import { CacheGroup } from './data/CacheGroup';
import { RepairGroup } from './data/RepairGroup';
import { ResetGroup } from './data/ResetGroup';
import { reveal } from './data/reveal';
import { SafetyCopiesGroup } from './data/SafetyCopiesGroup';
import { SettingsPage } from './SettingsPage';

export interface DataSettingsViewProps {
  loc: Translations;
  language: Language;
  showMessage: (msg: string, isError?: boolean) => void;
  /** Reloads what a restore or a reset changed. */
  onDataChanged: () => Promise<unknown>;
  libraryRefresh: LibraryRefreshProgress;
}

const ignore = () => {};

/** Backup & Reset. */
export function DataSettingsView({ loc, language, showMessage, onDataChanged, libraryRefresh }: DataSettingsViewProps) {
  const maintenance = useMaintenanceManager({ loc, showMessage, onDataChanged });
  const repairTools = useRepairTools({ loc, maintenance, onDataChanged });
  const { refreshCopies } = maintenance;
  const handleRestored = useCallback(
    () => Promise.all([onDataChanged(), refreshCopies()]),
    [onDataChanged, refreshCopies],
  );
  const backup = useBackupManager({ loc, showMessage, onRestored: handleRestored });
  // One flag for the whole page, also while a file picker is open: two steps never open at once.
  const busy = maintenance.isBusy || backup.isBusy;
  const isLibraryBusy = libraryRefresh.running;

  return (
    <SettingsPage title={loc.settings.nav.data} icon={<Save />}>
      <BackupGroup loc={loc} language={language} busy={busy} backup={backup} />
      <ResetGroup loc={loc} busy={busy} isLibraryBusy={isLibraryBusy} onReset={maintenance.reset} />
      <LibraryRefreshPanel
        loc={loc}
        libraryRefresh={libraryRefresh}
        libraryRefreshSummary={null}
        dismissLibraryRefreshSummary={ignore}
      />
      <CacheGroup loc={loc} busy={busy} isLibraryBusy={isLibraryBusy} tools={repairTools} />
      <RepairGroup loc={loc} busy={busy} isLibraryBusy={isLibraryBusy} tools={repairTools} />
      {maintenance.notice && (
        <Callout ref={reveal} tone="green" role="status" icon={<Check />}>{maintenance.notice}</Callout>
      )}
      <SafetyCopiesGroup
        loc={loc}
        language={language}
        copies={maintenance.copies}
        busy={busy || isLibraryBusy}
        onRestore={maintenance.restoreCopy}
        onDelete={maintenance.deleteCopy}
      />
    </SettingsPage>
  );
}
