// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIBRARY_TABLE,
  columnWidth,
  fitColumns,
  fitTable,
  gridTemplate,
  libraryColumn,
  moveColumn,
  parseLibraryTableConfig,
  resizeColumn,
  saveResized,
  toggleColumn,
  type LibraryColumnId,
} from './libraryColumnsModel';

const fixedSum = (ids: LibraryColumnId[]): number =>
  ids.filter((id) => id !== 'title').reduce((sum, id) => sum + libraryColumn(id).defaultWidth, 0);

describe('parseLibraryTableConfig', () => {
  it('rejects values that are not an object', () => {
    expect(parseLibraryTableConfig('[]')).toBeUndefined();
    expect(parseLibraryTableConfig('null')).toBeUndefined();
    expect(parseLibraryTableConfig('"x"')).toBeUndefined();
    expect(() => parseLibraryTableConfig('{oops')).toThrow();
  });

  it('fills missing fields with the defaults', () => {
    expect(parseLibraryTableConfig('{}')).toEqual(DEFAULT_LIBRARY_TABLE);
  });

  it('drops unknown columns, adds required ones and keeps registry order', () => {
    const cfg = parseLibraryTableConfig(JSON.stringify({ visible: ['genre', 'nope', 'artist', 'genre', 42] }));
    expect(cfg?.visible).toEqual(['title', 'artist', 'genre', 'actions']);
  });

  it('clamps widths and drops broken or non-resizable ones', () => {
    const cfg = parseLibraryTableConfig(
      JSON.stringify({ widths: { artist: 9999, year: 10, genre: 'wide', bpm: null, title: 500, actions: 300, ghost: 100 } }),
    );
    expect(cfg?.widths).toEqual({ artist: 400, year: 52 });
  });

  it('reads the display flags and ignores the wrong types', () => {
    expect(parseLibraryTableConfig('{"compact":true,"showCovers":false}')).toMatchObject({ compact: true, showCovers: false });
    expect(parseLibraryTableConfig('{"compact":"yes"}')?.compact).toBe(false);
  });
});

describe('columnWidth', () => {
  it('uses the default width without a saved one and clamps a saved one', () => {
    expect(columnWidth({}, 'artist')).toBe(180);
    expect(columnWidth({ artist: 250.4 }, 'artist')).toBe(250);
    expect(columnWidth({ artist: 5 }, 'artist')).toBe(90);
    expect(columnWidth({ artist: Number.NaN }, 'artist')).toBe(180);
  });
});

describe('toggleColumn', () => {
  it('turns an optional column on in registry order and off again', () => {
    const on = toggleColumn(DEFAULT_LIBRARY_TABLE, 'genre');
    expect(on.visible).toEqual(['index', 'title', 'artist', 'genre', 'year', 'quality', 'duration', 'plays', 'rating', 'added', 'actions']);
    expect(toggleColumn(on, 'genre').visible).toEqual(DEFAULT_LIBRARY_TABLE.visible);
  });

  it('keeps required columns on', () => {
    expect(toggleColumn(DEFAULT_LIBRARY_TABLE, 'title')).toBe(DEFAULT_LIBRARY_TABLE);
    expect(toggleColumn(DEFAULT_LIBRARY_TABLE, 'actions').visible).toContain('actions');
  });
});

describe('fitColumns', () => {
  const visible = DEFAULT_LIBRARY_TABLE.visible;

  it('shows every chosen column before the table is measured', () => {
    expect(fitColumns(visible, {}, 0)).toEqual({ shown: visible, hiddenByFit: [] });
  });

  it('shows every chosen column when they fit', () => {
    const needed = fixedSum(visible) + 200;
    expect(fitColumns(visible, {}, needed).shown).toEqual(visible);
  });

  it('hides the lowest-priority columns first, one at a time', () => {
    const needed = fixedSum(visible) + 200;
    const fit = fitColumns(visible, {}, needed - 1);
    expect(fit.hiddenByFit).toEqual(['added']);
    expect(fit.shown).not.toContain('added');
    expect(fitColumns(visible, {}, needed - 120).hiddenByFit).toEqual(['year', 'added']);
  });

  it('never hides title or actions, even when nothing fits', () => {
    const fit = fitColumns(visible, {}, 50);
    expect(fit.shown).toEqual(['title', 'actions']);
    expect(fit.hiddenByFit).toHaveLength(visible.length - 2);
  });

  it('counts the saved widths', () => {
    const needed = fixedSum(visible) + 200;
    expect(fitColumns(visible, { artist: 181 }, needed).hiddenByFit).toEqual(['added']);
  });
});

describe('fitTable', () => {
  const { visible } = DEFAULT_LIBRARY_TABLE;
  const needed = fixedSum(visible) + 200;

  it('tightens columns the user never resized before it hides one', () => {
    const fit = fitTable({ visible, widths: {} }, needed - 60);
    expect(fit.hiddenByFit).toEqual([]);
    expect(fit.widths.artist).toBeLessThan(180);
    expect(fit.widths.artist).toBeGreaterThanOrEqual(90);
  });

  it('keeps a width the user chose', () => {
    expect(fitTable({ visible, widths: { artist: 200 } }, needed - 60).widths.artist).toBe(200);
  });

  it('hides columns once the tightest step is still too wide', () => {
    const fit = fitTable({ visible, widths: {} }, 560);
    expect(fit.hiddenByFit).toContain('added');
    expect(fit.shown).toContain('title');
  });

  it('shows the columns in the order the user chose', () => {
    const cfg = moveColumn(DEFAULT_LIBRARY_TABLE, 'duration', 'title');
    expect(fitTable(cfg, 0).shown.slice(0, 4)).toEqual(['index', 'duration', 'title', 'artist']);
  });
});

describe('moveColumn', () => {
  const shown = (cfg: typeof DEFAULT_LIBRARY_TABLE) => fitTable(cfg, 0).shown;

  it('puts a column after the target when it moves right and before it when it moves left', () => {
    expect(shown(moveColumn(DEFAULT_LIBRARY_TABLE, 'artist', 'quality')).slice(1, 5)).toEqual(['title', 'year', 'quality', 'artist']);
    expect(shown(moveColumn(DEFAULT_LIBRARY_TABLE, 'quality', 'artist')).slice(1, 5)).toEqual(['title', 'quality', 'artist', 'year']);
  });

  it('keeps the row buttons last', () => {
    expect(moveColumn(DEFAULT_LIBRARY_TABLE, 'actions', 'title')).toBe(DEFAULT_LIBRARY_TABLE);
    expect(moveColumn(DEFAULT_LIBRARY_TABLE, 'title', 'actions')).toBe(DEFAULT_LIBRARY_TABLE);
  });

  it('survives saving, and a column unknown to the saved order follows its registry neighbour', () => {
    const moved = moveColumn(DEFAULT_LIBRARY_TABLE, 'rating', 'title');
    expect(parseLibraryTableConfig(JSON.stringify(moved))).toEqual(moved);
    const old = parseLibraryTableConfig(JSON.stringify({ order: ['title', 'ghost', 'index', 'title'] }));
    expect(old?.order?.slice(0, 3)).toEqual(['title', 'artist', 'album']);
    expect(old?.order).toHaveLength(moved.order?.length ?? 0);
  });
});

describe('saveResized', () => {
  it('stores the resized column only and forgets it on reset', () => {
    expect(saveResized({ year: 60 }, 'artist', { artist: 220, album: 111 })).toEqual({ year: 60, artist: 220 });
    expect(saveResized({ year: 60, artist: 220 }, 'artist', { album: 111 })).toEqual({ year: 60 });
  });
});

describe('gridTemplate', () => {
  it('gives fixed px tracks and a flexible title', () => {
    expect(gridTemplate(['index', 'title', 'artist', 'actions'], { artist: 220 })).toBe('48px minmax(200px,1fr) 220px 104px');
  });
});

describe('resizeColumn', () => {
  const shown: LibraryColumnId[] = ['index', 'title', 'artist', 'duration', 'actions'];
  // 48 + 180 + 72 + 104 = 404 fixed; with Title at its 200px minimum the table needs 604px.
  const roomy = 2000;

  it('grows a column left of Title with the pointer (handle on its right edge)', () => {
    expect(resizeColumn(shown, {}, 'index', 10, roomy)).toEqual({ index: 58 });
  });

  it('grows a column right of Title against the pointer (handle on its left edge)', () => {
    expect(resizeColumn(shown, {}, 'artist', -40, roomy)).toEqual({ artist: 220 });
    expect(resizeColumn(shown, {}, 'artist', 30, roomy)).toEqual({ artist: 150 });
  });

  it('measures from the starting widths, not the last move', () => {
    const start = { artist: 200 };
    expect(resizeColumn(shown, start, 'artist', -10, roomy)).toEqual({ artist: 210 });
    expect(start).toEqual({ artist: 200 });
  });

  it('clamps to the column limits', () => {
    expect(resizeColumn(shown, {}, 'artist', -1000, roomy)).toEqual({ artist: 400 });
    expect(resizeColumn(shown, {}, 'artist', 1000, roomy)).toEqual({ artist: 90 });
  });

  it('stops growing when Title reaches its minimum width', () => {
    // 50px to spare above the 604px the table needs.
    expect(resizeColumn(shown, {}, 'artist', -200, 654)).toEqual({ artist: 230 });
  });

  it('never forces a shrink when the table is already too narrow, but still allows one', () => {
    expect(resizeColumn(shown, {}, 'artist', -50, 500)).toEqual({ artist: 180 });
    expect(resizeColumn(shown, {}, 'artist', 20, 500)).toEqual({ artist: 160 });
  });

  it('leaves Title, Actions and hidden columns alone', () => {
    const widths = { artist: 200 };
    expect(resizeColumn(shown, widths, 'title', 50, roomy)).toBe(widths);
    expect(resizeColumn(shown, widths, 'actions', 50, roomy)).toBe(widths);
    expect(resizeColumn(shown, widths, 'genre', 50, roomy)).toBe(widths);
  });
});
