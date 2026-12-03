import type React from 'react';
import { useCallback, useRef, useState } from 'react';
import { cn } from '../../utils/cn';
import { Button } from './Button';
import { ChevronDown } from './icons';
import { MenuItem, Popover } from './Popover';

export interface SelectOption<V extends string | number> {
  value: V;
  label: string;
  /** Hover tooltip of the option. */
  title?: string;
}

export interface SelectProps<V extends string | number> {
  value: V;
  options: readonly SelectOption<V>[];
  onChange: (value: V) => void;
  size?: 'sm' | 'md';
  disabled?: boolean;
  /** Id of the trigger, for a `FieldLabel`'s `htmlFor`. */
  id?: string;
  /** Accessible name when no `FieldLabel` names the select. */
  'aria-label'?: string;
  /** Which edge of the trigger the list lines up with. */
  align?: 'start' | 'end';
  /** Classes for the trigger's box; it fills its container unless this sets a width. */
  className?: string;
}

/**
 * Drop-down choice with the app's own menu. Not a native `<select>`: WebKitGTK draws that list
 * with the system GTK theme, out of reach of CSS.
 */
export function Select<V extends string | number>({
  value,
  options,
  onChange,
  size = 'md',
  disabled,
  id,
  'aria-label': ariaLabel,
  align = 'start',
  className,
}: SelectProps<V>) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const current = options.find((option) => option.value === value);

  const onTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
    } else if (e.key === 'Enter' || e.key === ' ') {
      // The button still clicks; the player's Space hotkey must not swallow it.
      e.stopPropagation();
    }
  };

  const pick = (next: V) => {
    close();
    triggerRef.current?.focus();
    if (next !== value) onChange(next);
  };

  return (
    <Popover
      open={open && !disabled}
      onClose={close}
      fixed
      matchWidth
      align={align}
      role="listbox"
      label={ariaLabel}
      rootClassName={cn('w-full min-w-0', className)}
      className="max-w-[90vw] min-w-0"
      trigger={
        <Button
          ref={triggerRef}
          id={id}
          role="combobox"
          size={size}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen((prev) => !prev)}
          onKeyDown={onTriggerKeyDown}
          className="w-full min-w-0 justify-between bg-field/95 hover:bg-field"
        >
          <span className="min-w-0 truncate">{current?.label}</span>
          <ChevronDown size={12} className="shrink-0 text-accent-pink" aria-hidden="true" />
        </Button>
      }
    >
      {options.map((option) => (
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
    </Popover>
  );
}
