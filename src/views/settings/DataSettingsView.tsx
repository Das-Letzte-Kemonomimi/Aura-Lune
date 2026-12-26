import { useCallback } from 'react';
import { Callout } from '../../components/ui';
import { Check, Save } from '../../components/ui/icons';
import { useMaintenanceManager } from '../../hooks/useMaintenanceManager';
import { useRepairTools } from '../../hooks/useRepairTools';
import type { LibraryRefreshProgress } from '../../types/library';
import { LibraryRefreshPanel } from '../library/sections/LibraryRefreshPanel';
import { BackupGroup, type BackupGroupProps } from './data/BackupGroup';
import { CacheGroup } from './data/CacheGroup';
import { RepairGroup } from './data/RepairGroup';
import { ResetGroup } from './data/ResetGroup';
import { reveal } from './data/reveal';
import { SafetyCopiesGroup } from './data/SafetyCopiesGroup';
import { SettingsPage } from './SettingsPage';

export interface DataSettingsViewProps extends Omit<BackupGroupProps, 'onRestored'> {
  /** Reloads what a restore or a reset changed. */
  onDataChanged: () => Promise<unknown>;
  libraryRefresh: LibraryRefreshProgress;
}

const ignore = () => {};

/** Backup & Reset. */
export function DataSettingsView({ onDataChanged, libraryRefresh, ...shared }: DataSettingsViewProps) {
  const { loc, language, showMessage } = shared;
  const maintenance = useMaintenanceManager({ loc, showMessage, onDataChanged });
  const repairTools = useRepairTools({ loc, maintenance, onDataChanged });
  const { refreshCopies } = maintenance;
  const handleRestored = useCallback(
    () => Promise.all([onDataChanged(), refreshCopies()]),
    [onDataChanged, refreshCopies],
  );
  const busy = maintenance.isBusy || libraryRefresh.running;

  return (
    <SettingsPage title={loc.settings.nav.data} icon={<Save />}>
      <BackupGroup {...shared} onRestored={handleRestored} />
      <ResetGroup loc={loc} busy={busy} onReset={maintenance.reset} />
      <LibraryRefreshPanel
        loc={loc}
        libraryRefresh={libraryRefresh}
        libraryRefreshSummary={null}
        dismissLibraryRefreshSummary={ignore}
      />
      <CacheGroup loc={loc} busy={busy} tools={repairTools} />
      <RepairGroup loc={loc} busy={busy} tools={repairTools} />
      {maintenance.notice && (
        <Callout ref={reveal} tone="green" role="status" icon={<Check size={16} />}>{maintenance.notice}</Callout>
      )}
      <SafetyCopiesGroup
        loc={loc}
        language={language}
        copies={maintenance.copies}
        busy={busy}
        onRestore={maintenance.restoreCopy}
        onDelete={maintenance.deleteCopy}
      />
    </SettingsPage>
  );
}
