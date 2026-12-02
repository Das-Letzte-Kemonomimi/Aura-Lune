import { useCallback } from 'react';
import { usePersistedState } from './usePersistedState';
import {
  DEFAULT_LIBRARY_TABLE,
  parseLibraryTableConfig,
  toggleColumn,
  type LibraryColumnId,
  type LibraryColumnWidths,
  type LibraryTableConfig,
} from '../views/library/sections/libraryColumnsModel';

export const LIBRARY_TABLE_STORAGE_KEY = 'auralune_library_table';

/** Columns, widths and density of the library track table, saved across restarts. */
export function useLibraryTableConfig() {
  const [cfg, setCfg] = usePersistedState<LibraryTableConfig>(LIBRARY_TABLE_STORAGE_KEY, DEFAULT_LIBRARY_TABLE, {
    parse: parseLibraryTableConfig,
    serialize: JSON.stringify,
  });

  const toggle = useCallback((id: LibraryColumnId) => setCfg((prev) => toggleColumn(prev, id)), [setCfg]);
  const setWidths = useCallback((widths: LibraryColumnWidths) => setCfg((prev) => ({ ...prev, widths })), [setCfg]);
  const resetWidths = useCallback(() => setCfg((prev) => ({ ...prev, widths: {} })), [setCfg]);
  const reset = useCallback(() => setCfg(DEFAULT_LIBRARY_TABLE), [setCfg]);
  const setCompact = useCallback((compact: boolean) => setCfg((prev) => ({ ...prev, compact })), [setCfg]);
  const setShowCovers = useCallback((showCovers: boolean) => setCfg((prev) => ({ ...prev, showCovers })), [setCfg]);

  return { cfg, toggle, setWidths, resetWidths, reset, setCompact, setShowCovers };
}

export type LibraryTableConfigApi = ReturnType<typeof useLibraryTableConfig>;
