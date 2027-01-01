import {
  LIBRARY_COLUMN_IDS,
  isRecord,
  parseLibraryTableConfig,
  type LibraryColumnId,
  type LibraryColumnWidths,
  type LibraryTableConfig,
} from '../../../library/sections/libraryColumnsModel';

/** Current queue table settings. */
export const QUEUE_TABLE_STORAGE_KEY = 'auralune_queue_table';
/** The boolean-flag settings the queue table used before it shared the library column system. */
export const LEGACY_QUEUE_COLUMNS_STORAGE_KEY = 'auralune_queue_columns_v1';

/**
 * Library columns the queue can show, in registry order. Plays and Rating are left out because
 * their cells are interactive and the queue has no handlers for them.
 */
export const QUEUE_COLUMN_IDS: readonly LibraryColumnId[] = LIBRARY_COLUMN_IDS.filter(
  (id) => id !== 'plays' && id !== 'rating',
);

/** Columns the queue shows out of the box (Path stays off, as it always was). */
export const DEFAULT_QUEUE_TABLE: LibraryTableConfig = {
  visible: ['index', 'title', 'artist', 'album', 'quality', 'duration', 'actions'],
  widths: {},
  compact: false,
  showCovers: true,
};

/** Settings saved by older versions: one flag per column. A missing flag takes its old default. */
const LEGACY_COLUMN_FLAGS: readonly { flag: string; column: LibraryColumnId; byDefault: boolean }[] = [
  { flag: 'showIndex', column: 'index', byDefault: true },
  { flag: 'showArtist', column: 'artist', byDefault: true },
  { flag: 'showAlbum', column: 'album', byDefault: true },
  { flag: 'showFormatBadge', column: 'quality', byDefault: true },
  { flag: 'showDuration', column: 'duration', byDefault: true },
  { flag: 'showPath', column: 'path', byDefault: false },
];
const LEGACY_FLAGS = [...LEGACY_COLUMN_FLAGS.map(({ flag }) => flag), 'showCover', 'compactMode'];

/** Maps the per-column flags of the old queue settings onto the shared table config. */
export function migrateLegacyQueueColumns(legacy: Record<string, unknown>): LibraryTableConfig {
  const isOn = (flag: string, byDefault: boolean) => Boolean(legacy[flag] ?? byDefault);
  const enabled = new Set<LibraryColumnId>(['title', 'actions']);
  for (const { flag, column, byDefault } of LEGACY_COLUMN_FLAGS) {
    if (isOn(flag, byDefault)) enabled.add(column);
  }
  return {
    visible: QUEUE_COLUMN_IDS.filter((id) => enabled.has(id)),
    widths: {},
    compact: isOn('compactMode', false),
    showCovers: isOn('showCover', true),
  };
}

/** Drops columns the queue cannot show; the shared parser has already added the required ones. */
function restrictToQueueColumns(cfg: LibraryTableConfig): LibraryTableConfig {
  const widths: LibraryColumnWidths = {};
  for (const id of QUEUE_COLUMN_IDS) {
    if (cfg.widths[id] !== undefined) widths[id] = cfg.widths[id];
  }
  return { ...cfg, visible: cfg.visible.filter((id) => QUEUE_COLUMN_IDS.includes(id)), widths };
}

/**
 * Validator for the persisted queue table (`JSON.parse` may throw; `usePersistedState` treats that as
 * invalid). Accepts the current format and the legacy flags, so the old key migrates on first load.
 */
export function parseQueueTableConfig(raw: string): LibraryTableConfig | undefined {
  const obj: unknown = JSON.parse(raw);
  if (!isRecord(obj)) return undefined;
  if (Array.isArray(obj.visible)) {
    const parsed = parseLibraryTableConfig(raw);
    return parsed && restrictToQueueColumns(parsed);
  }
  return LEGACY_FLAGS.some((flag) => typeof obj[flag] === 'boolean') ? migrateLegacyQueueColumns(obj) : undefined;
}
