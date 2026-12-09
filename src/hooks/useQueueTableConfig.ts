import { useColumnTableConfig } from './useColumnTableConfig';
import {
  DEFAULT_QUEUE_TABLE,
  LEGACY_QUEUE_COLUMNS_STORAGE_KEY,
  parseQueueTableConfig,
  QUEUE_TABLE_STORAGE_KEY,
} from '../views/player/sections/queue/queueColumnsModel';

/** Columns, widths and density of the Now Playing queue table, saved across restarts. */
export function useQueueTableConfig() {
  return useColumnTableConfig({
    storageKey: QUEUE_TABLE_STORAGE_KEY,
    defaults: DEFAULT_QUEUE_TABLE,
    parse: parseQueueTableConfig,
    legacyKeys: [LEGACY_QUEUE_COLUMNS_STORAGE_KEY],
  });
}

export type QueueTableConfigApi = ReturnType<typeof useQueueTableConfig>;
