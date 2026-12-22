import type React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../utils/cn';
import { iconSize } from './iconSize';
import { pressedTones, type Tone } from './tones';

const chipVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-tint font-semibold whitespace-nowrap text-fg-secondary hover:text-fg',
  {
    variants: {
      size: {
        xs: cn('px-2 py-0.5 text-xxs', iconSize.chip.xs),
        sm: cn('px-2.5 py-1 text-xs', iconSize.chip.sm),
        /** Level with a default `Button`. */
        md: cn('px-2.5 py-2 text-ui', iconSize.chip.md),
        /** Level with a large `Button` (big screen). */
        lg: cn('px-5 py-2.5 text-sm', iconSize.chip.lg),
      },
    },
    defaultVariants: { size: 'sm' },
  },
);

export interface ChipProps
  extends Omit<React.ComponentProps<'button'>, 'aria-pressed'>,
    VariantProps<typeof chipVariants> {
  /** Toggled on. Rendered as `aria-pressed`, which also drives the pressed look. */
  pressed: boolean;
  tone?: Tone;
}

/** Toggle chip (presets, filters, on/off options). */
export function Chip({ pressed, tone = 'purple', size, type = 'button', className, ...props }: ChipProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      className={cn(chipVariants({ size }), pressedTones[tone], className)}
      {...props}
    />
  );
}

export interface OptionCardProps extends Omit<React.ComponentProps<'button'>, 'aria-pressed'> {
  /** The selected option. Rendered as `aria-pressed`, which also drives the selected look. */
  pressed: boolean;
  tone?: Tone;
  /** `row`: a compact list row (label left, extra content right) instead of a stacked card. */
  orientation?: 'column' | 'row';
}

/**
 * A large selectable option with a title and description (UI scale, icon style). It is the
 * card-sized sibling of `Chip`: the same pressed tint, laid out as a column.
 */
export function OptionCard({ pressed, tone = 'purple', orientation = 'column', type = 'button', className, ...props }: OptionCardProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      className={cn(
        'flex min-w-0 rounded-xl border border-line bg-card text-left text-fg hover:border-line-accent',
        orientation === 'row' ? 'w-full flex-row items-center justify-between gap-3 px-3.5 py-3' : 'flex-col items-start gap-1 p-4',
        pressedTones[tone],
        className,
      )}
      {...props}
    />
  );
}
