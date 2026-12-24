import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { clearSearchStreamCache, getSearchCacheStats } from '../api/search';
import type { Translations } from '../i18n';
import { readPortablePreferences } from '../state/portablePreferences';
import type { AnalysisKind, CacheKind, DatabaseReport } from '../types/maintenance';
import { formatBytes } from '../utils/fileSizeFormat';
import { fmt } from '../utils/fmt';
import type { UseMaintenanceManagerReturn } from './useMaintenanceManager';
import { notifyProvidersChanged } from './useProvidersConfig';

/** Tells the provider lists that this page, not one of them, emptied the cache. */
const REPAIR_SOURCE_TOKEN = -2;

export function isHealthy(report: DatabaseReport): boolean {
  return report.damage.length === 0 && report.loose_rows === 0 && report.search_ok;
}

export interface UseRepairToolsOptions {
  loc: Translations;
  maintenance: Pick<UseMaintenanceManagerReturn, 'run' | 'setNotice'>;
  onDataChanged: () => Promise<unknown>;
}

/** Checking and repairing the database, emptying the caches and redoing the song analysis. */
export function useRepairTools({ loc, maintenance, onDataChanged }: UseRepairToolsOptions) {
  const { run, setNotice } = maintenance;
  const { repair: t } = loc;
  /** The problems found last; `null` when there are none or nothing was checked. */
  const [problems, setProblems] = useState<DatabaseReport | null>(null);
  /** Whether `problems` are what a repair left behind. */
  const [wasRepaired, setWasRepaired] = useState(false);
  const [cacheSizes, setCacheSizes] = useState<Partial<Record<CacheKind, number>>>({});

  const refreshCacheSizes = useCallback(async () => {
    try {
      const [thumbnails, streams] = await Promise.all([
        invoke<number>('get_thumbnail_cache_size'),
        getSearchCacheStats(),
      ]);
      setCacheSizes({ thumbnails, streams: streams?.used_bytes });
    } catch (e: unknown) {
      console.warn('Failed to read the cache sizes:', errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void refreshCacheSizes();
  }, [refreshCacheSizes]);

  const checkDatabase = useCallback(() => run(async () => {
    setProblems(null);
    const report = await invoke<DatabaseReport>('check_database');
    setWasRepaired(false);
    if (isHealthy(report)) setNotice(t.healthy);
    else setProblems(report);
    return true;
  }), [run, setNotice, t.healthy]);

  const repairDatabase = useCallback(() => run(async () => {
    const report = await invoke<DatabaseReport>('repair_database', { interface: readPortablePreferences() });
    setWasRepaired(true);
    const healthy = isHealthy(report);
    setProblems(healthy ? null : report);
    await onDataChanged();
    if (healthy) setNotice(t.repaired);
    return healthy;
  }), [onDataChanged, run, setNotice, t.repaired]);

  const clearCache = useCallback((kind: CacheKind) => run(async () => {
    const freed = kind === 'thumbnails'
      ? await invoke<number>('clear_thumbnail_cache')
      : await clearSearchStreamCache();
    if (kind === 'streams') notifyProvidersChanged(REPAIR_SOURCE_TOKEN);
    await refreshCacheSizes();
    setNotice(fmt(t.cleared, formatBytes(freed)));
    return true;
  }), [refreshCacheSizes, run, setNotice, t.cleared]);

  const redoAnalysis = useCallback((kinds: AnalysisKind[]) => run(async () => {
    await invoke('redo_analysis', { kinds });
    setNotice(t.redone);
    return true;
  }), [run, setNotice, t.redone]);

  return { problems, wasRepaired, cacheSizes, checkDatabase, repairDatabase, clearCache, redoAnalysis };
}

export type RepairTools = ReturnType<typeof useRepairTools>;
