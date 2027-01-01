import type React from 'react';
import { useRef } from 'react';
import { cva } from 'class-variance-authority';
import { useGlide } from '../../hooks/useGlide';
import { cn } from '../../utils/cn';
import { tabAfterKey, tabIdOf } from './tabKeys';
import { markerTones, selectedTones, type Tone } from './tones';

const tabVariants = cva(
  'relative z-1 isolate inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-transparent font-semibold whitespace-nowrap text-fg-muted hover:text-fg aria-selected:z-0',
  {
    variants: {
      size: {
        sm: 'px-2.5 py-1 text-xs',
        md: 'px-3.5 py-1.5 text-ui',
      },
      variant: {
        /** Filled marker in a dark container. */
        pill: '',
        /** Tabs of a panel, on the line above their content; the line comes from the call site. */
        underline: 'pt-1.5 pb-2.5 text-sm',
      },
    },
    defaultVariants: { size: 'md', variant: 'pill' },
  },
);

export interface SegmentedItem<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  /** Accessible name when `label` is not plain text (or is empty). */
  ariaLabel?: string;
  /** Native tooltip. */
  title?: string;
  disabled?: boolean;
  /** Overrides the group tone for this tab (e.g. a warning filter). */
  tone?: Tone;
}

interface SegmentedControlProps<T extends string> {
  items: readonly SegmentedItem<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Accessible name of the whole group. */
  label: string;
  size?: 'sm' | 'md';
  variant?: 'pill' | 'underline';
  /** Id of the `tabpanel` the tabs switch; the selected tab then has the id `tabIdOf(panelId, value)`. */
  panelId?: string;
  tone?: Tone;
  /** Stretch the tabs to fill the row. */
  fullWidth?: boolean;
  className?: string;
}

/**
 * One-of-many switch (view modes, tab bars). Rendered as a `tablist`: only the selected tab is in
 * the Tab order, and the arrow keys, Home and End move the selection.
 */
export function SegmentedControl<T extends string>({
  items,
  value,
  onChange,
  label,
  size,
  variant = 'pill',
  panelId,
  tone = 'purple',
  fullWidth,
  className,
}: SegmentedControlProps<T>) {
  const marker = useGlide(value);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    // Up and Down stay with the page, and with the player's volume keys.
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') return;
    const enabled = items.flatMap((item, i) => (item.disabled ? [] : [i]));
    const moved = tabAfterKey(e.key, enabled.indexOf(index), enabled.length);
    if (moved === null) return;
    e.preventDefault();
    e.stopPropagation();
    const next = enabled[moved];
    onChange(items[next].value);
    tabRefs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        'relative inline-flex max-w-full flex-wrap gap-1',
        variant === 'pill' && 'rounded-xl bg-black/30 p-1',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {items.map((item, index) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            id={panelId && tabIdOf(panelId, item.value)}
            aria-controls={selected ? panelId : undefined}
            aria-selected={selected}
            aria-label={item.ariaLabel}
            title={item.title}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.value)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={cn(tabVariants({ size, variant }), selectedTones[item.tone ?? tone], fullWidth && 'flex-1')}
          >
            {selected && (
              <span
                ref={marker}
                aria-hidden="true"
                className={cn(
                  'absolute -z-1',
                  variant === 'pill'
                    ? ['-inset-px rounded-[inherit]', markerTones[item.tone ?? tone]]
                    : 'inset-x-2 -bottom-0.5 h-0.75 rounded-full bg-accent-purple',
                )}
              />
            )}
            {item.icon}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
