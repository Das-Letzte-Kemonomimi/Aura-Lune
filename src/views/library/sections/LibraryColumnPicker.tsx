import { useCallback, useState } from 'react';
import { RotateCcw, Settings, SlidersHorizontal, X } from '../../../components/ui/icons';
import { Button, Chip, IconButton, Popover, SectionHeader } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { LibraryTableConfigApi } from '../../../hooks/useLibraryTableConfig';
import { fmt } from '../../../utils/fmt';
import { LIBRARY_COLUMNS, type LibraryColumnGroup, type LibraryColumnId } from './libraryColumnsModel';
import { libraryColumnGroupLabels, libraryColumnLabels } from './libraryLabels';

const GROUPS: readonly LibraryColumnGroup[] = ['basic', 'album', 'audio', 'stats', 'file'];

const OPTION_CLASS =
  'flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-transparent px-2.5 py-1.5 text-ui text-fg-muted hover:bg-white/5 has-checked:border-accent-purple/35 has-checked:bg-accent-purple/15 has-checked:text-fg';

function Option({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className={OPTION_CLASS}>
      <span className="truncate">{label}</span>
      <input type="checkbox" checked={checked} onChange={onChange} className="accent-accent-purple" />
    </label>
  );
}

export interface LibraryColumnPickerProps {
  loc: Translations;
  table: Pick<LibraryTableConfigApi, 'cfg' | 'toggle' | 'reset' | 'resetWidths' | 'setCompact' | 'setShowCovers'>;
  /** Chosen columns the window is currently too narrow for. */
  hiddenByFit: readonly LibraryColumnId[];
}

/** "Columns" chip with a popover to choose the track table's columns and density. */
export function LibraryColumnPicker({ loc, table, hiddenByFit }: LibraryColumnPickerProps) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { cfg } = table;
  const labels = libraryColumnLabels(loc);
  const groupLabels = libraryColumnGroupLabels(loc);
  const optional = LIBRARY_COLUMNS.filter((c) => !c.required);

  return (
    <Popover
      open={open}
      onClose={close}
      role="dialog"
      label={loc.library.columnsTitle}
      align="end"
      className="w-96 max-w-[90vw] gap-3 p-4"
      trigger={
        <Chip tone="purple" pressed={open} onClick={() => setOpen((prev) => !prev)} aria-haspopup="dialog">
          <SlidersHorizontal size={13} />
          {loc.library.columns}
        </Chip>
      }
    >
      <SectionHeader
        icon={<Settings size={15} />}
        title={loc.library.columnsTitle}
        description={loc.library.columnsDesc}
        actions={
          <IconButton size="sm" label={loc.common.close} onClick={close}>
            <X size={15} />
          </IconButton>
        }
      />

      <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto pr-1">
        {GROUPS.map((group) => (
          <div key={group} role="group" aria-label={groupLabels[group]}>
            <div className="label-caps mb-1 px-1 text-fg-muted">{groupLabels[group]}</div>
            <div className="grid grid-cols-2 gap-1">
              {optional
                .filter((c) => c.group === group)
                .map((c) => (
                  <Option
                    key={c.id}
                    label={c.id === 'index' ? loc.library.colIndex : labels[c.id]}
                    checked={cfg.visible.includes(c.id)}
                    onChange={() => table.toggle(c.id)}
                  />
                ))}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-1 border-t border-line pt-3">
        <Option label={loc.library.compactRows} checked={cfg.compact} onChange={() => table.setCompact(!cfg.compact)} />
        <Option label={loc.library.showCovers} checked={cfg.showCovers} onChange={() => table.setShowCovers(!cfg.showCovers)} />
      </div>

      {hiddenByFit.length > 0 && (
        <p className="text-xs text-fg-muted" role="status">
          {fmt(loc.library.columnsHiddenByFit, hiddenByFit.map((id) => labels[id]).join(', '))}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" onClick={table.resetWidths}>
            <RotateCcw size={12} /> {loc.library.resetWidths}
          </Button>
          <Button variant="ghost" size="sm" onClick={table.reset}>
            <RotateCcw size={12} /> {loc.library.resetColumns}
          </Button>
        </div>
        <Button variant="tinted" tone="purple" size="sm" onClick={close}>
          {loc.queue.done}
        </Button>
      </div>
    </Popover>
  );
}
