import type React from 'react';
import { cn } from '../../utils/cn';

export interface CheckboxProps extends Omit<React.ComponentProps<'input'>, 'type' | 'size'> {
  /** Renders a full-width option row (text left, box right). Without it, pass `aria-label`. */
  label?: React.ReactNode;
}

/** Native checkbox in the theme accent, bare or as a selectable option row. */
export function Checkbox({ label, className, ...props }: CheckboxProps) {
  const box = (
    <input
      type="checkbox"
      className={cn(
        'size-3.5 shrink-0 cursor-pointer accent-accent-purple disabled:cursor-not-allowed disabled:opacity-45',
        !label && className,
      )}
      {...props}
    />
  );
  if (!label) return box;
  return (
    <label
      className={cn(
        'flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-transparent px-2.5 py-1.5 text-ui text-fg-muted hover:bg-white/5 has-checked:border-accent-purple/35 has-checked:bg-accent-purple/15 has-checked:text-fg has-disabled:cursor-not-allowed',
        className,
      )}
    >
      <span className="min-w-0 truncate">{label}</span>
      {box}
    </label>
  );
}
