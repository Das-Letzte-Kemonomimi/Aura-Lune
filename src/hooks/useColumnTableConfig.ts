import { useCallback } from 'react';
import { usePersistedState } from './usePersistedState';
import {
  toggleColumn,
  type LibraryColumnId,
  type LibraryColumnWidths,
  type LibraryTableConfig,
} from '../views/library/sections/libraryColumnsModel';

export interface ColumnTableConfigOptions {
  storageKey: string;
  defaults: LibraryTableConfig;
  /** Validator for the saved text; `undefined` = invalid (use the default). */
  parse: (raw: string) => LibraryTableConfig | undefined;
  /** Older keys read while `storageKey` does not exist yet. `parse` must accept their format too. */
  legacyKeys?: readonly string[];
}

/** Columns, widths and density of a column-configurable track table, saved across restarts. */
export function useColumnTableConfig({ storageKey, defaults, parse, legacyKeys }: ColumnTableConfigOptions) {
  const [cfg, setCfg] = usePersistedState<LibraryTableConfig>(storageKey, defaults, {
    parse,
    serialize: JSON.stringify,
    legacyKeys,
  });

  const toggle = useCallback((id: LibraryColumnId) => setCfg((prev) => toggleColumn(prev, id)), [setCfg]);
  const setWidths = useCallback((widths: LibraryColumnWidths) => setCfg((prev) => ({ ...prev, widths })), [setCfg]);
  const resetWidths = useCallback(() => setCfg((prev) => ({ ...prev, widths: {} })), [setCfg]);
  const reset = useCallback(() => setCfg(defaults), [setCfg, defaults]);
  const setCompact = useCallback((compact: boolean) => setCfg((prev) => ({ ...prev, compact })), [setCfg]);
  const setShowCovers = useCallback((showCovers: boolean) => setCfg((prev) => ({ ...prev, showCovers })), [setCfg]);

  return { cfg, toggle, setWidths, resetWidths, reset, setCompact, setShowCovers };
}

export type ColumnTableConfigApi = ReturnType<typeof useColumnTableConfig>;
