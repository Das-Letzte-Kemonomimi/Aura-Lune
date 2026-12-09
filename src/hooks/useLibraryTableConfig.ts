import { useColumnTableConfig } from './useColumnTableConfig';
import { DEFAULT_LIBRARY_TABLE, parseLibraryTableConfig } from '../views/library/sections/libraryColumnsModel';

export const LIBRARY_TABLE_STORAGE_KEY = 'auralune_library_table';

/** Columns, widths and density of the library track table, saved across restarts. */
export function useLibraryTableConfig() {
  return useColumnTableConfig({
    storageKey: LIBRARY_TABLE_STORAGE_KEY,
    defaults: DEFAULT_LIBRARY_TABLE,
    parse: parseLibraryTableConfig,
  });
}

export type LibraryTableConfigApi = ReturnType<typeof useLibraryTableConfig>;
