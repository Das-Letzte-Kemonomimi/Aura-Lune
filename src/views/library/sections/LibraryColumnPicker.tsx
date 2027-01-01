import { useCallback, useState } from 'react';
import { RotateCcw, SlidersHorizontal, X } from '../../../components/ui/icons';
import { Button, Checkbox, IconButton, Popover, ScrollList, SectionHeader } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { LibraryTableConfigApi } from '../../../hooks/useLibraryTableConfig';
import { fmt } from '../../../utils/fmt';
import { LIBRARY_COLUMNS, type LibraryColumnGroup, type LibraryColumnId } from './libraryColumnsModel';
import { libraryColumnGroupLabels, libraryColumnLabels } from './libraryLabels';

const GROUPS: readonly LibraryColumnGroup[] = ['basic', 'album', 'audio', 'stats', 'file'];

export interface LibraryColumnPickerProps {
  loc: Translations;
  table: Pick<LibraryTableConfigApi, 'cfg' | 'toggle' | 'reset' | 'resetWidths' | 'setCompact' | 'setShowCovers'>;
  /** Chosen columns the window is currently too narrow for. */
  hiddenByFit: readonly LibraryColumnId[];
  /** Columns the table can show; defaults to every library column. */
  columnIds?: readonly LibraryColumnId[];
  /** As large as the buttons next to it. */
  size?: 'sm' | 'md';
}

/** "Columns" button with a popover to choose the track table's columns and density. */
export function LibraryColumnPicker({ loc, table, hiddenByFit, columnIds, size }: LibraryColumnPickerProps) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { cfg } = table;
  const labels = libraryColumnLabels(loc);
  const groupLabels = libraryColumnGroupLabels(loc);
  const optional = LIBRARY_COLUMNS.filter((c) => !c.required && (!columnIds || columnIds.includes(c.id)));

  return (
    <Popover
      open={open}
      onClose={close}
      role="dialog"
      label={loc.library.columnsTitle}
      align="end"
      className="w-96 max-w-[90vw] gap-3 p-4"
      trigger={
        <Button size={size} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((prev) => !prev)}>
          <SlidersHorizontal /> {loc.library.columns}
        </Button>
      }
    >
      <SectionHeader
        title={loc.library.columnsTitle}
        actions={
          <IconButton size="sm" label={loc.common.close} onClick={close}>
            <X />
          </IconButton>
        }
      />

      <ScrollList className="flex max-h-[50vh] flex-col gap-3">
        {GROUPS.map((group) => (
          <div key={group} role="group" aria-label={groupLabels[group]}>
            <h4 className="label-caps mb-1 px-2.5">{groupLabels[group]}</h4>
            <div className="grid grid-cols-2 gap-1">
              {optional
                .filter((c) => c.group === group)
                .map((c) => (
                  <Checkbox
                    key={c.id}
                    label={c.id === 'index' ? loc.library.colIndex : labels[c.id]}
                    checked={cfg.visible.includes(c.id)}
                    onChange={() => table.toggle(c.id)}
                  />
                ))}
            </div>
          </div>
        ))}
      </ScrollList>

      <div className="grid grid-cols-2 gap-1 border-t border-line pt-3">
        <Checkbox label={loc.library.compactRows} checked={cfg.compact} onChange={() => table.setCompact(!cfg.compact)} />
        <Checkbox label={loc.library.showCovers} checked={cfg.showCovers} onChange={() => table.setShowCovers(!cfg.showCovers)} />
      </div>

      {hiddenByFit.length > 0 && (
        <p className="text-xs text-fg-muted" role="status">
          {fmt(loc.library.columnsHiddenByFit, hiddenByFit.map((id) => labels[id]).join(', '))}
        </p>
      )}

      <div className="flex flex-wrap gap-1 border-t border-line pt-3">
        <Button variant="ghost" size="sm" onClick={table.resetWidths}>
          <RotateCcw /> {loc.library.resetWidths}
        </Button>
        <Button variant="ghost" size="sm" onClick={table.reset}>
          <RotateCcw /> {loc.library.resetColumns}
        </Button>
      </div>
    </Popover>
  );
}
