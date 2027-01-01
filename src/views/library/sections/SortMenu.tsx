import React, { useState } from 'react';
import { Button, MenuItem, Popover } from '../../../components/ui';
import { SortAscending, SortDescending } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';

interface SortMenuProps<F extends string> {
  loc: Translations;
  /** Accessible name of the button and its panel. */
  label: string;
  field: F;
  options: readonly { value: F; label: string }[];
  order: 'asc' | 'desc';
  onSort: (field: F, order: 'asc' | 'desc') => void;
  /** Extra choices above the fields, e.g. grouping. */
  children?: React.ReactNode;
}

/** Sort button that names the current field; choosing that field again turns the direction around. */
export function SortMenu<F extends string>({ loc, label, field, options, order, onSort, children }: SortMenuProps<F>) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === field)?.label ?? field;
  const directionLabel = order === 'asc' ? loc.library.sortAscTooltip : loc.library.sortDescTooltip;
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      role="dialog"
      label={label}
      align="end"
      className="w-80 max-w-[90vw] gap-2 p-3"
      trigger={
        <Button
          variant="secondary"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${label} ${current}, ${directionLabel}`}
          title={`${label} ${current}`}
          onClick={() => setOpen((prev) => !prev)}
        >
          {order === 'asc' ? <SortAscending /> : <SortDescending />} <span className="max-lg:hidden">{current}</span>
        </Button>
      }
    >
      {children}
      <div role="menu" aria-label={label} className="grid max-h-[45vh] grid-cols-2 gap-0.5 overflow-y-auto">
        {options.map((option) => (
          <MenuItem
            key={option.value}
            selected={option.value === field}
            icon={option.value !== field ? undefined : order === 'asc' ? <SortAscending size={15} /> : <SortDescending size={15} />}
            title={option.value === field ? directionLabel : undefined}
            onClick={() => onSort(option.value, option.value === field && order === 'asc' ? 'desc' : 'asc')}
            className="px-2 py-1.5"
          >
            {option.label}
          </MenuItem>
        ))}
      </div>
    </Popover>
  );
}
