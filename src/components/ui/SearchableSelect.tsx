import type React from 'react';
import { useCallback, useRef, useState } from 'react';
import { cn } from '../../utils/cn';
import { Button } from './Button';
import { TextField } from './Field';
import { ChevronDown, Search } from './icons';
import { MenuItem, Popover } from './Popover';
import type { SelectOption } from './Select';

export interface SearchableSelectProps<V extends string | number> {
  value: V;
  options: readonly SelectOption<V>[];
  onChange: (value: V) => void;
  /** Accessible name and placeholder of the search field. */
  searchLabel: string;
  /** Shown when no option matches the search. */
  emptyText: string;
  /** Accessible name of the trigger and the panel. */
  'aria-label': string;
  /** Which edge of the trigger the panel lines up with. */
  align?: 'start' | 'end';
  /** Classes for the trigger's box. */
  className?: string;
}

/** `Select` with a search field, for lists too long to scroll through (installed fonts). */
export function SearchableSelect<V extends string | number>({
  value,
  options,
  onChange,
  searchLabel,
  emptyText,
  'aria-label': ariaLabel,
  align = 'end',
  className,
}: SearchableSelectProps<V>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  const current = options.find((option) => option.value === value);
  const needle = query.trim().toLowerCase();
  const matches = needle ? options.filter((option) => option.label.toLowerCase().includes(needle)) : options;

  const toggle = () => {
    setQuery('');
    setOpen((prev) => !prev);
  };

  const pick = (next: V) => {
    close();
    triggerRef.current?.focus();
    if (next !== value) onChange(next);
  };

  const items = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);

  // Keys typed in the panel never reach the player's hotkeys. Escape is handled by `Popover`.
  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === 'Tab') {
      triggerRef.current?.focus();
      close();
      return;
    }
    const inSearch = e.target === searchRef.current;
    if (e.key === 'Enter' && inSearch) {
      e.preventDefault();
      if (matches.length > 0) pick(matches[0].value);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = items();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    // The search field sits between the last and the first option.
    const from = inSearch ? (step === 1 ? -1 : list.length) : list.indexOf(e.target as HTMLElement);
    (list[from + step] ?? searchRef.current)?.focus();
  };

  return (
    <Popover
      open={open}
      onClose={close}
      fixed
      matchWidth
      align={align}
      role="dialog"
      label={ariaLabel}
      rootClassName={cn('w-full min-w-0', className)}
      className="max-w-[90vw] pt-0"
      trigger={
        <Button
          ref={triggerRef}
          role="combobox"
          aria-label={ariaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={toggle}
          // The button still clicks; the player's Space hotkey must not swallow it.
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
          }}
          className="w-full min-w-0 justify-between bg-field/95 hover:bg-field"
        >
          <span className="min-w-0 truncate">{current?.label}</span>
          <ChevronDown size={12} className="shrink-0 text-accent-pink" aria-hidden="true" />
        </Button>
      }
    >
      <div className="contents" onKeyDown={onPanelKeyDown}>
        <div className="sticky top-0 z-1 shrink-0 bg-modal py-1.5">
          <TextField
            ref={searchRef}
            size="sm"
            autoFocus
            icon={<Search size={14} />}
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div ref={listRef} role="listbox" aria-label={ariaLabel} className="flex flex-col gap-0.5">
          {matches.map((option) => (
            <MenuItem
              key={option.value}
              option
              selected={option.value === value}
              title={option.title}
              onClick={() => pick(option.value)}
            >
              {option.label}
            </MenuItem>
          ))}
        </div>
        {matches.length === 0 && <p className="px-3 py-2 text-ui text-fg-muted">{emptyText}</p>}
      </div>
    </Popover>
  );
}
