import { useCallback } from 'react';
import { usePersistedState } from './usePersistedState';
import {
  moveColumn,
  saveResized,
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
  /** Stores the width of the one column that was resized, taken from the widths on screen. */
  const resize = useCallback(
    (id: LibraryColumnId, widths: LibraryColumnWidths) => setCfg((prev) => ({ ...prev, widths: saveResized(prev.widths, id, widths) })),
    [setCfg],
  );
  const move = useCallback((id: LibraryColumnId, target: LibraryColumnId) => setCfg((prev) => moveColumn(prev, id, target)), [setCfg]);
  const resetWidths = useCallback(() => setCfg((prev) => ({ ...prev, widths: {} })), [setCfg]);
  const reset = useCallback(() => setCfg(defaults), [setCfg, defaults]);
  const setCompact = useCallback((compact: boolean) => setCfg((prev) => ({ ...prev, compact })), [setCfg]);
  const setShowCovers = useCallback((showCovers: boolean) => setCfg((prev) => ({ ...prev, showCovers })), [setCfg]);

  return { cfg, toggle, resize, move, resetWidths, reset, setCompact, setShowCovers };
}

export type ColumnTableConfigApi = ReturnType<typeof useColumnTableConfig>;
