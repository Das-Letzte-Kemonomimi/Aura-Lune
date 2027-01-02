import type React from 'react';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { ColumnResizeHandle } from '../../views/library/sections/ColumnResizeHandle';
import { ALIGN_CLASS } from '../../views/library/sections/libraryColumnCells';
import {
  libraryColumn,
  type LibraryColumnId,
  type LibraryColumnWidths,
} from '../../views/library/sections/libraryColumnsModel';
import { libraryColumnLabels } from '../../views/library/sections/libraryLabels';
import type { LibrarySortField } from '../../views/library/sections/trackModel';
import { Checkbox } from '../ui';
import { SortAscending, SortDescending } from '../ui/icons';
import { useColumnDrag } from './useColumnDrag';
import type { TrackTableFit } from './useTrackTableFit';

interface TrackTableHeaderProps {
  loc: Translations;
  fit: TrackTableFit;
  selection: { all: boolean; some: boolean; toggleAll: () => void };
  /** Without it the headers only move and resize (the queue has an order of its own). */
  sort?: { field: LibrarySortField; order: 'asc' | 'desc'; onSort: (field: LibrarySortField) => void };
  onResize: (id: LibraryColumnId, widths: LibraryColumnWidths) => void;
  onMove: (id: LibraryColumnId, target: LibraryColumnId) => void;
  /** `false` when the rows are a listbox, where table roles would be wrong. */
  tableRoles?: boolean;
}

const DIRECTIONS = {
  asc: { ariaSort: 'ascending', Icon: SortAscending },
  desc: { ariaSort: 'descending', Icon: SortDescending },
} as const;

const DROP_MARK = {
  before: 'before:absolute before:inset-y-1 before:left-0 before:w-0.75 before:rounded-full before:bg-accent-purple',
  after: 'before:absolute before:inset-y-1 before:right-0 before:w-0.75 before:rounded-full before:bg-accent-purple',
};

/**
 * Header band of a track table. A header sorts on click, moves its column when dragged (or with
 * Alt and the arrow keys) and is resized at its edge. Header and rows share the `--track-cols` template.
 */
export function TrackTableHeader({ loc, fit, selection, sort, onResize, onMove, tableRoles = true }: TrackTableHeaderProps) {
  const { shown } = fit;
  const labels = libraryColumnLabels(loc);
  const { drag, handlers } = useColumnDrag(onMove);
  const cellRole = tableRoles ? 'columnheader' : undefined;

  const onKeyDown = (id: LibraryColumnId, e: React.KeyboardEvent<HTMLElement>) => {
    if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    const target = shown.at(Math.max(0, shown.indexOf(id) + (e.key === 'ArrowRight' ? 1 : -1)));
    if (!target) return;
    const headerEl = e.currentTarget.closest('[data-track-header]');
    onMove(id, target);
    // Moving a column reorders DOM nodes via insertBefore, which can drop focus in WebKit/Chromium.
    requestAnimationFrame(() => {
      headerEl?.querySelector<HTMLElement>(`[data-column="${id}"] button`)?.focus();
    });
  };

  const dropSide = (id: LibraryColumnId): keyof typeof DROP_MARK | undefined => {
    if (drag?.over !== id || drag.id === id) return undefined;
    return shown.indexOf(drag.id) < shown.indexOf(id) ? 'after' : 'before';
  };

  /** The button that sorts by a column and moves it. */
  const columnButton = (id: LibraryColumnId, name: string) => {
    const { align, sortField } = libraryColumn(id);
    const sortable = sort && sortField ? { ...sort, active: sort.field === sortField, run: () => sort.onSort(sortField) } : undefined;
    const sortHint = id === 'index' ? loc.library.sortDefaultTooltip : fmt(loc.library.sortColumnTooltip, labels[id]);
    const { Icon } = DIRECTIONS[sortable?.order ?? 'asc'];
    return (
      <button
        type="button"
        data-stationary
        title={`${sortable ? sortHint : name}\n${loc.library.moveColumnHint}`}
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
        onClick={sortable?.run}
        onKeyDown={(e) => onKeyDown(id, e)}
        {...handlers(id)}
        className={cn(
          'inline-flex size-full min-w-0 touch-none items-center gap-1 rounded-sm font-semibold',
          ALIGN_CLASS[align],
          sortable ? 'cursor-pointer hover:text-fg' : 'cursor-grab active:cursor-grabbing',
          sortable?.active ? 'text-fg' : 'text-fg-secondary',
        )}
      >
        <span className="truncate">{labels[id]}</span>
        {sortable?.active && <Icon size={16} className="shrink-0 text-accent-purple" />}
      </button>
    );
  };

  const columnHeader = (id: LibraryColumnId) => {
    const { align, sortField, resizable } = libraryColumn(id);
    const name = id === 'index' ? loc.library.colIndex : labels[id];
    const active = sort !== undefined && sort.field === sortField;
    const ariaSort = active ? DIRECTIONS[sort.order].ariaSort : 'none';
    const side = dropSide(id);
    return (
      <div
        key={id}
        role={cellRole}
        data-column={id}
        aria-sort={sort && sortField ? ariaSort : undefined}
        className={cn(
          'relative flex h-full min-w-0 items-center px-2',
          ALIGN_CLASS[align],
          active && 'after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-accent-purple',
          drag?.id === id && 'opacity-50',
          side && DROP_MARK[side],
        )}
      >
        {id === 'actions' ? <span className="sr-only">{labels[id]}</span> : columnButton(id, name)}
        {resizable && (
          <ColumnResizeHandle id={id} label={fmt(loc.library.resizeColumn, name)} fit={fit} onCommit={(widths) => onResize(id, widths)} />
        )}
      </div>
    );
  };

  return (
    <div role={tableRoles ? 'rowgroup' : undefined} className="track-band sticky top-0 z-10 border-y border-line">
      <div
        role={tableRoles ? 'row' : undefined}
        aria-rowindex={tableRoles ? 1 : undefined}
        data-track-header
        className="group/head grid h-9 grid-cols-(--track-cols) items-center text-xs"
      >
        <div role={cellRole} className="flex items-center pl-1.5">
          <Checkbox
            aria-label={loc.queue.selectAll}
            checked={selection.all}
            ref={(el) => {
              if (el) el.indeterminate = selection.some && !selection.all;
            }}
            onChange={selection.toggleAll}
          />
        </div>
        {shown.map(columnHeader)}
      </div>
    </div>
  );
}
