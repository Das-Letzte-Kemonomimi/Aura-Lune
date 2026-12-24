import type { LibrarySortField } from './trackModel';

/** Every column a track table can show, in the default display order. */
export const LIBRARY_COLUMN_IDS = [
  'index',
  'title',
  'artist',
  'album',
  'albumArtist',
  'genre',
  'composer',
  'year',
  'trackNo',
  'quality',
  'sampleRate',
  'bitDepth',
  'bitrate',
  'channels',
  'bpm',
  'key',
  'replayGain',
  'duration',
  'plays',
  'playTime',
  'lastPlayed',
  'rating',
  'added',
  'modified',
  'fileSize',
  'path',
  'actions',
] as const;
export type LibraryColumnId = (typeof LIBRARY_COLUMN_IDS)[number];

export type LibraryColumnGroup = 'basic' | 'album' | 'audio' | 'stats' | 'file';

export interface LibraryColumnDef {
  id: LibraryColumnId;
  /** Section of the column picker. */
  group: LibraryColumnGroup;
  /** Clicking the header sorts by this field. */
  sortField?: LibrarySortField;
  /** Widths in px. Title is flexible: it takes the free space and never shrinks below `minWidth`. */
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  align: 'start' | 'center' | 'end';
  /** Lower = hidden first when the window is too narrow for every chosen column. */
  fitPriority: number;
  /** Always shown and never listed in the picker (title, actions). */
  required?: true;
  resizable: boolean;
}

type ColumnSpec = Omit<LibraryColumnDef, 'id' | 'fitPriority' | 'resizable'> & { resizable?: false };

const SPECS: Record<LibraryColumnId, ColumnSpec> = {
  index: { group: 'basic', sortField: 'default', defaultWidth: 48, minWidth: 40, maxWidth: 72, align: 'center' },
  title: { group: 'basic', sortField: 'title', defaultWidth: 200, minWidth: 200, maxWidth: 200, align: 'start', required: true },
  artist: { group: 'basic', sortField: 'artist', defaultWidth: 180, minWidth: 90, maxWidth: 400, align: 'start' },
  album: { group: 'album', sortField: 'album', defaultWidth: 180, minWidth: 90, maxWidth: 400, align: 'start' },
  albumArtist: { group: 'album', sortField: 'album_artist', defaultWidth: 160, minWidth: 90, maxWidth: 400, align: 'start' },
  genre: { group: 'album', sortField: 'genre', defaultWidth: 120, minWidth: 70, maxWidth: 260, align: 'start' },
  composer: { group: 'album', sortField: 'composer', defaultWidth: 160, minWidth: 90, maxWidth: 400, align: 'start' },
  year: { group: 'album', sortField: 'year', defaultWidth: 64, minWidth: 52, maxWidth: 96, align: 'center' },
  trackNo: { group: 'album', sortField: 'track_no', defaultWidth: 64, minWidth: 48, maxWidth: 96, align: 'center' },
  quality: { group: 'audio', sortField: 'quality', defaultWidth: 148, minWidth: 112, maxWidth: 220, align: 'start' },
  sampleRate: { group: 'audio', defaultWidth: 84, minWidth: 64, maxWidth: 120, align: 'end' },
  bitDepth: { group: 'audio', defaultWidth: 64, minWidth: 52, maxWidth: 96, align: 'end' },
  bitrate: { group: 'audio', sortField: 'bitrate', defaultWidth: 88, minWidth: 64, maxWidth: 120, align: 'end' },
  channels: { group: 'audio', defaultWidth: 64, minWidth: 52, maxWidth: 96, align: 'center' },
  bpm: { group: 'audio', sortField: 'bpm', defaultWidth: 64, minWidth: 52, maxWidth: 96, align: 'end' },
  key: { group: 'audio', sortField: 'key', defaultWidth: 72, minWidth: 56, maxWidth: 110, align: 'center' },
  replayGain: { group: 'audio', defaultWidth: 84, minWidth: 64, maxWidth: 120, align: 'end' },
  duration: { group: 'basic', sortField: 'duration', defaultWidth: 72, minWidth: 68, maxWidth: 100, align: 'end' },
  plays: { group: 'stats', sortField: 'plays', defaultWidth: 72, minWidth: 56, maxWidth: 100, align: 'center' },
  playTime: { group: 'stats', sortField: 'play_time', defaultWidth: 96, minWidth: 72, maxWidth: 140, align: 'end' },
  lastPlayed: { group: 'stats', sortField: 'last_played', defaultWidth: 120, minWidth: 90, maxWidth: 180, align: 'start' },
  rating: { group: 'stats', sortField: 'rating', defaultWidth: 112, minWidth: 100, maxWidth: 140, align: 'center' },
  added: { group: 'file', sortField: 'added', defaultWidth: 110, minWidth: 90, maxWidth: 160, align: 'start' },
  modified: { group: 'file', sortField: 'date', defaultWidth: 110, minWidth: 90, maxWidth: 160, align: 'start' },
  fileSize: { group: 'file', sortField: 'file_size', defaultWidth: 84, minWidth: 64, maxWidth: 120, align: 'end' },
  path: { group: 'file', defaultWidth: 240, minWidth: 120, maxWidth: 600, align: 'start' },
  actions: { group: 'basic', defaultWidth: 104, minWidth: 104, maxWidth: 136, align: 'center', required: true, resizable: false },
};

/** Optional columns from the first to be hidden for lack of space to the last. */
const FIT_ORDER: readonly LibraryColumnId[] = [
  'path',
  'modified',
  'fileSize',
  'channels',
  'bitDepth',
  'sampleRate',
  'bitrate',
  'replayGain',
  'playTime',
  'lastPlayed',
  'trackNo',
  'composer',
  'genre',
  'albumArtist',
  'key',
  'bpm',
  'added',
  'year',
  'album',
  'plays',
  'rating',
  'quality',
  'index',
  'duration',
  'artist',
];

/** The column registry, in the default display order. */
export const LIBRARY_COLUMNS: readonly LibraryColumnDef[] = LIBRARY_COLUMN_IDS.map((id) => {
  const spec = SPECS[id];
  const fit = FIT_ORDER.indexOf(id);
  return {
    ...spec,
    id,
    fitPriority: spec.required ? Number.POSITIVE_INFINITY : fit + 1,
    resizable: spec.resizable ?? id !== 'title',
  };
});

const BY_ID = new Map<LibraryColumnId, LibraryColumnDef>(LIBRARY_COLUMNS.map((c) => [c.id, c]));
const ORDER = new Map<LibraryColumnId, number>(LIBRARY_COLUMN_IDS.map((id, i) => [id, i]));

export const libraryColumn = (id: LibraryColumnId): LibraryColumnDef => BY_ID.get(id) as LibraryColumnDef;
export const isLibraryColumnId = (v: unknown): v is LibraryColumnId => typeof v === 'string' && BY_ID.has(v as LibraryColumnId);

const REQUIRED_IDS = LIBRARY_COLUMNS.filter((c) => c.required).map((c) => c.id);
const TITLE_MIN = libraryColumn('title').minWidth;

export type LibraryColumnWidths = Partial<Record<LibraryColumnId, number>>;

export interface LibraryTableConfig {
  /** Enabled columns, always in registry order and always including the required ones. */
  visible: LibraryColumnId[];
  /** User-set widths in px; a missing entry means the column adapts to the window. */
  widths: LibraryColumnWidths;
  /** Every column in the order the user dragged the headers into; missing = registry order. */
  order?: LibraryColumnId[];
  /** Shorter rows with smaller covers. */
  compact: boolean;
  showCovers: boolean;
}

/** Same columns as the table had before columns became configurable. */
export const DEFAULT_LIBRARY_TABLE: LibraryTableConfig = {
  visible: ['index', 'title', 'artist', 'year', 'quality', 'duration', 'plays', 'rating', 'added', 'actions'],
  widths: {},
  compact: false,
  showCovers: true,
};

const byRegistryOrder = (a: LibraryColumnId, b: LibraryColumnId): number => (ORDER.get(a) ?? 0) - (ORDER.get(b) ?? 0);
const clamp = (n: number, min: number, max: number): number => Math.min(Math.max(n, min), max);

/** Known ids, without duplicates, plus the required ones, in registry order. */
function normalizeVisible(ids: readonly unknown[]): LibraryColumnId[] {
  const set = new Set<LibraryColumnId>(REQUIRED_IDS);
  for (const id of ids) if (isLibraryColumnId(id)) set.add(id);
  return [...set].sort(byRegistryOrder);
}

/**
 * A complete column order from a saved one: unknown and repeated ids are dropped, a column the saved
 * order does not know yet follows its registry neighbour, and the row buttons stay last.
 */
export function normalizeOrder(ids: readonly unknown[]): LibraryColumnId[] {
  const order: LibraryColumnId[] = [...new Set(ids.filter(isLibraryColumnId))].filter((id) => id !== 'actions');
  LIBRARY_COLUMN_IDS.forEach((id, i) => {
    if (id === 'actions' || order.includes(id)) return;
    order.splice(i === 0 ? 0 : order.indexOf(LIBRARY_COLUMN_IDS[i - 1]) + 1, 0, id);
  });
  return [...order, 'actions'];
}

/** Moves a column to the place of `target`: after it when moving right, before it when moving left. */
export function moveColumn(cfg: LibraryTableConfig, id: LibraryColumnId, target: LibraryColumnId): LibraryTableConfig {
  if (id === target || id === 'actions' || target === 'actions') return cfg;
  const order = normalizeOrder(cfg.order ?? LIBRARY_COLUMN_IDS);
  const movingRight = order.indexOf(id) < order.indexOf(target);
  const next = order.filter((other) => other !== id);
  next.splice(next.indexOf(target) + (movingRight ? 1 : 0), 0, id);
  return { ...cfg, order: next };
}

/** Saved width of a column clamped to its limits, or its default width. */
export function columnWidth(widths: LibraryColumnWidths, id: LibraryColumnId): number {
  const def = libraryColumn(id);
  const saved = widths[id];
  return saved === undefined || !Number.isFinite(saved) ? def.defaultWidth : clamp(Math.round(saved), def.minWidth, def.maxWidth);
}

/**
 * Validator for the persisted config (`JSON.parse` may throw; `usePersistedState` treats that as invalid).
 * Unknown columns and broken widths are dropped and missing fields take their defaults, so a config
 * saved by an older or newer version still loads.
 */
export function parseLibraryTableConfig(raw: string): LibraryTableConfig | undefined {
  const data: unknown = JSON.parse(raw);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const obj = data as Record<string, unknown>;

  const visible = Array.isArray(obj.visible) ? normalizeVisible(obj.visible) : DEFAULT_LIBRARY_TABLE.visible;

  const widths: LibraryColumnWidths = {};
  if (typeof obj.widths === 'object' && obj.widths !== null && !Array.isArray(obj.widths)) {
    for (const [id, w] of Object.entries(obj.widths as Record<string, unknown>)) {
      if (!isLibraryColumnId(id) || !libraryColumn(id).resizable) continue;
      if (typeof w !== 'number' || !Number.isFinite(w)) continue;
      widths[id] = columnWidth({ [id]: w }, id);
    }
  }

  return {
    visible,
    widths,
    ...(Array.isArray(obj.order) && { order: normalizeOrder(obj.order) }),
    compact: typeof obj.compact === 'boolean' ? obj.compact : DEFAULT_LIBRARY_TABLE.compact,
    showCovers: typeof obj.showCovers === 'boolean' ? obj.showCovers : DEFAULT_LIBRARY_TABLE.showCovers,
  };
}

/** Turns an optional column on or off; required columns stay on. */
export function toggleColumn(cfg: LibraryTableConfig, id: LibraryColumnId): LibraryTableConfig {
  if (libraryColumn(id).required) return cfg;
  const visible = cfg.visible.includes(id) ? cfg.visible.filter((v) => v !== id) : [...cfg.visible, id];
  return { ...cfg, visible: normalizeVisible(visible) };
}

/** Sum of the fixed-width columns (all but Title). */
const fixedWidth = (ids: readonly LibraryColumnId[], widths: LibraryColumnWidths): number =>
  ids.reduce((sum, id) => (id === 'title' ? sum : sum + columnWidth(widths, id)), 0);

/**
 * Columns that fit into `available` px: while the fixed columns plus Title's minimum do not fit, the
 * shown optional column with the lowest `fitPriority` is hidden. `available <= 0` (not measured yet)
 * shows every chosen column.
 */
export function fitColumns(
  visible: readonly LibraryColumnId[],
  widths: LibraryColumnWidths,
  available: number,
): { shown: LibraryColumnId[]; hiddenByFit: LibraryColumnId[] } {
  const shown = normalizeVisible(visible);
  const hiddenByFit: LibraryColumnId[] = [];
  if (available <= 0) return { shown, hiddenByFit };

  while (fixedWidth(shown, widths) + TITLE_MIN > available) {
    let drop = -1;
    shown.forEach((id, i) => {
      if (libraryColumn(id).required) return;
      if (drop < 0 || libraryColumn(id).fitPriority < libraryColumn(shown[drop]).fitPriority) drop = i;
    });
    if (drop < 0) break;
    hiddenByFit.push(...shown.splice(drop, 1));
  }
  return { shown, hiddenByFit: hiddenByFit.sort(byRegistryOrder) };
}

/** How far above its minimum an adaptive column may stay, tried from roomy to tight. */
const TIGHTEN_STEPS = [1, 0.8, 0.6, 0.45, 0.3] as const;

export interface TableFit {
  /** Columns to render, in the user's order. */
  shown: LibraryColumnId[];
  /** Chosen columns the window is too narrow for. */
  hiddenByFit: LibraryColumnId[];
  /** Width of every fixed column at this window size; not what is saved. */
  widths: LibraryColumnWidths;
}

/**
 * Fits the chosen columns into `available` px. Columns the user never resized narrow first, step by
 * step; only when even the tightest step is too wide are columns hidden (see {@link fitColumns}).
 */
export function fitTable(
  { visible, widths: saved, order }: Pick<LibraryTableConfig, 'visible' | 'widths' | 'order'>,
  available: number,
): TableFit {
  const at = (factor: number): TableFit => {
    const widths: LibraryColumnWidths = {};
    for (const id of visible) {
      if (id === 'title') continue;
      const { minWidth, defaultWidth } = libraryColumn(id);
      widths[id] = saved[id] === undefined ? Math.round(minWidth + (defaultWidth - minWidth) * factor) : columnWidth(saved, id);
    }
    return { ...fitColumns(visible, widths, available), widths };
  };
  let fit = at(TIGHTEN_STEPS[0]);
  for (const factor of TIGHTEN_STEPS.slice(1)) {
    if (fit.hiddenByFit.length === 0) break;
    fit = at(factor);
  }
  if (!order) return fit;
  return { ...fit, shown: [...fit.shown].sort((a, b) => order.indexOf(a) - order.indexOf(b)) };
}

/** The saved widths after resizing one column: only that column is stored, the others keep adapting. */
export function saveResized(saved: LibraryColumnWidths, id: LibraryColumnId, next: LibraryColumnWidths): LibraryColumnWidths {
  const widths = { ...saved };
  if (next[id] === undefined) delete widths[id];
  else widths[id] = columnWidth(next, id);
  return widths;
}

/** `grid-template-columns` for the shown columns: fixed px tracks, Title flexible. */
export function gridTemplate(shown: readonly LibraryColumnId[], widths: LibraryColumnWidths): string {
  return shown.map((id) => (id === 'title' ? `minmax(${TITLE_MIN}px,1fr)` : `${columnWidth(widths, id)}px`)).join(' ');
}

/**
 * Widths after dragging the resize handle of `id` by `dx` px, measured from `widths` (the widths when
 * the drag started). Title absorbs the change, so the boundary stays under the pointer: a column left
 * of Title has its handle on its right edge and grows with `+dx`; a column right of Title has it on
 * its left edge and grows with `-dx`. The result is clamped to the column's limits and to the free
 * space Title can give up (`available` minus the other fixed columns minus Title's minimum), but a
 * drag never forces a column narrower than it already was.
 */
export function resizeColumn(
  shown: readonly LibraryColumnId[],
  widths: LibraryColumnWidths,
  id: LibraryColumnId,
  dx: number,
  available: number,
): LibraryColumnWidths {
  const def = libraryColumn(id);
  const index = shown.indexOf(id);
  const titleIndex = shown.indexOf('title');
  if (!def.resizable || index < 0 || titleIndex < 0) return widths;

  const start = columnWidth(widths, id);
  let upper = def.maxWidth;
  if (available > 0) {
    const others = fixedWidth(shown, widths) - start;
    upper = Math.min(upper, Math.max(available - others - TITLE_MIN, start));
  }
  const next = clamp(Math.round(index < titleIndex ? start + dx : start - dx), def.minWidth, Math.max(upper, def.minWidth));
  if (next === widths[id]) return widths;
  return { ...widths, [id]: next };
}
