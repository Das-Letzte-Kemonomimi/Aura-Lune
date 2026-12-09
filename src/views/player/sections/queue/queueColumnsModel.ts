import {
  gridTemplate,
  LIBRARY_COLUMN_IDS,
  parseLibraryTableConfig,
  type LibraryColumnId,
  type LibraryColumnWidths,
  type LibraryTableConfig,
} from '../../../library/sections/libraryColumnsModel';

/** Current queue table settings. */
export const QUEUE_TABLE_STORAGE_KEY = 'auralune_queue_table';
/** The boolean-flag settings the queue table used before it shared the library column system. */
export const LEGACY_QUEUE_COLUMNS_STORAGE_KEY = 'auralune_queue_columns_v1';

/** Width (px) of the fixed leading track holding the selection checkbox and the drag grip. */
export const QUEUE_GUTTER_PX = 64;

/**
 * Library columns the queue can show, in registry order. Plays and Rating are left out because
 * their cells are interactive and the queue has no handlers for them.
 */
export const QUEUE_COLUMN_IDS: readonly LibraryColumnId[] = LIBRARY_COLUMN_IDS.filter(
  (id) => id !== 'plays' && id !== 'rating',
);

const QUEUE_COLUMN_SET: ReadonlySet<LibraryColumnId> = new Set(QUEUE_COLUMN_IDS);

/** Columns the queue shows out of the box (Path stays off, as it always was). */
export const DEFAULT_QUEUE_TABLE: LibraryTableConfig = {
  visible: ['index', 'title', 'artist', 'album', 'quality', 'duration', 'actions'],
  widths: {},
  compact: false,
  showCovers: true,
};

/** Settings saved by older versions: one flag per column. A missing flag takes its old default. */
interface LegacyQueueColumns {
  showIndex: boolean;
  showCover: boolean;
  showArtist: boolean;
  showAlbum: boolean;
  showFormatBadge: boolean;
  showDuration: boolean;
  showPath: boolean;
  compactMode: boolean;
}

const LEGACY_DEFAULTS: LegacyQueueColumns = {
  showIndex: true,
  showCover: true,
  showArtist: true,
  showAlbum: true,
  showFormatBadge: true,
  showDuration: true,
  showPath: false,
  compactMode: false,
};

const LEGACY_COLUMN_FLAGS: readonly (readonly [keyof LegacyQueueColumns, LibraryColumnId])[] = [
  ['showIndex', 'index'],
  ['showArtist', 'artist'],
  ['showAlbum', 'album'],
  ['showFormatBadge', 'quality'],
  ['showDuration', 'duration'],
  ['showPath', 'path'],
];

const isLegacyShape = (obj: Record<string, unknown>): boolean =>
  (Object.keys(LEGACY_DEFAULTS) as (keyof LegacyQueueColumns)[]).some((key) => typeof obj[key] === 'boolean');

/** Maps the per-column flags of the old queue settings onto the shared table config. */
export function migrateLegacyQueueColumns(legacy: Partial<LegacyQueueColumns>): LibraryTableConfig {
  const flags = { ...LEGACY_DEFAULTS, ...legacy };
  const enabled = new Set<LibraryColumnId>(['title', 'actions']);
  for (const [flag, id] of LEGACY_COLUMN_FLAGS) {
    if (flags[flag]) enabled.add(id);
  }
  return {
    visible: QUEUE_COLUMN_IDS.filter((id) => enabled.has(id)),
    widths: {},
    compact: flags.compactMode,
    showCovers: flags.showCover,
  };
}

/** Drops columns the queue cannot show; the shared parser has already added the required ones. */
function restrictToQueueColumns(cfg: LibraryTableConfig): LibraryTableConfig {
  const widths: LibraryColumnWidths = {};
  for (const [id, width] of Object.entries(cfg.widths) as [LibraryColumnId, number][]) {
    if (QUEUE_COLUMN_SET.has(id)) widths[id] = width;
  }
  return { ...cfg, visible: cfg.visible.filter((id) => QUEUE_COLUMN_SET.has(id)), widths };
}

/**
 * Validator for the persisted queue table (`JSON.parse` may throw; `usePersistedState` treats that as
 * invalid). Accepts the current format and the legacy flags, so the old key migrates on first load.
 */
export function parseQueueTableConfig(raw: string): LibraryTableConfig | undefined {
  const data: unknown = JSON.parse(raw);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const obj = data as Record<string, unknown>;

  if (Array.isArray(obj.visible)) {
    const parsed = parseLibraryTableConfig(raw);
    return parsed && restrictToQueueColumns(parsed);
  }
  if (isLegacyShape(obj)) return migrateLegacyQueueColumns(obj as Partial<LegacyQueueColumns>);
  return undefined;
}

/** `grid-template-columns` of the queue: the fixed gutter, then the shown columns. */
export function queueGridTemplate(shown: readonly LibraryColumnId[], widths: LibraryColumnWidths): string {
  return `${QUEUE_GUTTER_PX}px ${gridTemplate(shown, widths)}`;
}
