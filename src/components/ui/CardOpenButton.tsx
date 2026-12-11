import type React from 'react';
import { cn } from '../../utils/cn';

export interface CardOpenButtonProps extends Omit<React.ComponentProps<'button'>, 'children' | 'type' | 'aria-label'> {
  /** Accessible name of the action, also the tooltip unless `title` is given. */
  label: string;
}

/**
 * Invisible button covering its `relative` parent, so a click anywhere on a card or row activates
 * it. It is a real element rather than a stretched `::after`: the hover `translate`/`filter` of a
 * button would make it the pseudo-element's containing block and shrink the click area to its text.
 * Controls that stay clickable on their own go above it with `relative z-2`.
 */
export function CardOpenButton({ label, className, ...props }: CardOpenButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-stationary
      className={cn('absolute inset-0 z-1 rounded-[inherit] focus-visible:-outline-offset-2', className)}
      {...props}
    />
  );
}
