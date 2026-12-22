import type React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../utils/cn';
import { iconSize } from './iconSize';
import { tintedTones, type Tone } from './tones';

/*
 * Hover lift, focus outline, press scale, transitions and the disabled look all come from the
 * button rules in `styles/base.css`. Never add `transition-*`, `cursor-*` or disabled opacity here
 * or at a call site.
 */
const buttonVariants = cva(
  'inline-flex items-center justify-center rounded-lg border font-semibold whitespace-nowrap',
  {
    variants: {
      variant: {
        /** The one main action of a screen or dialog. */
        primary: 'border-transparent bg-accent-gradient text-on-accent',
        /** Every other action. */
        secondary: 'border-transparent bg-tint text-fg hover:bg-tint-strong',
        /** A button that reports a state (saved, bit-perfect, a warning); the colour comes from `tone`. */
        tinted: '',
        /** Destructive actions (delete, reset, clear). */
        danger: 'border-accent-red/35 bg-accent-red/15 text-accent-red',
        /** Low-emphasis text action. */
        ghost: 'border-transparent bg-transparent text-fg-muted hover:text-fg',
      },
      size: {
        /** Dense readouts and jump rails (nudges, pan reset, A–Z). */
        xs: cn('gap-1 rounded-md px-1.5 py-0.5 text-xxs', iconSize.button.xs),
        sm: cn('gap-1.5 px-2.5 py-1 text-xs', iconSize.button.sm),
        md: cn('gap-2 px-3.5 py-2 text-ui', iconSize.button.md),
        lg: cn('gap-2 px-5 py-2.5 text-sm', iconSize.button.lg),
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export interface ButtonProps extends React.ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  /** Colour of a `tinted` button. */
  tone?: Tone;
}

/** Text button (optionally with an icon before or after the label). `type="button"` by default. */
export function Button({ variant, size, tone = 'purple', type = 'button', className, ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size }), variant === 'tinted' && tintedTones[tone], className)}
      {...props}
    />
  );
}

const iconButtonVariants = cva('inline-flex shrink-0 items-center justify-center rounded-lg border', {
  variants: {
    variant: {
      ghost: 'border-transparent bg-transparent text-fg-muted hover:text-fg',
      secondary: 'border-transparent bg-tint text-fg-secondary hover:bg-tint-strong hover:text-fg',
      /** Round play / main action: the brand gradient with a pink glow that grows with the size. */
      primary: 'rounded-full border-transparent bg-accent-gradient text-on-accent shadow-accent-pink/45 hover:text-on-accent',
      /** Destructive icon action (close a drawer that discards, delete). */
      danger: 'border-accent-red/35 bg-accent-red/15 text-accent-red hover:bg-accent-red/25 hover:text-accent-red',
      /** Round dark button floating over artwork (cover tiles, hero images). */
      overlay: 'rounded-full border-transparent bg-black/70 text-fg hover:bg-black/80',
      /** Round skip buttons flanking a play button. */
      transport: 'rounded-full border-transparent bg-white/8 text-fg',
    },
    size: {
      /** Inline actions inside a field, a mini bar or a row. */
      xs: cn('size-6', iconSize.iconButton.xs),
      sm: cn('size-7', iconSize.iconButton.sm),
      /** Toolbar and dock buttons. */
      toolbar: cn('size-8 rounded-xl', iconSize.iconButton.toolbar),
      md: cn('size-9', iconSize.iconButton.md),
      lg: cn('size-10', iconSize.iconButton.lg),
      /** Transport play button. */
      xl: cn('size-14', iconSize.iconButton.xl),
      /** Big-screen play button. */
      '2xl': cn('size-16', iconSize.iconButton['2xl']),
    },
  },
  compoundVariants: [
    { variant: 'primary', size: ['xs', 'sm', 'toolbar'], className: 'shadow-halo-sm' },
    { variant: 'primary', size: ['md', 'lg'], className: 'shadow-halo-lg' },
    { variant: 'primary', size: ['xl', '2xl'], className: 'shadow-halo-xl shadow-accent-pink/55' },
    // `toolbar` sets the radius of square buttons; round variants keep their circle.
    { variant: ['primary', 'overlay', 'transport'], size: 'toolbar', className: 'rounded-full' },
  ],
  defaultVariants: { variant: 'ghost', size: 'md' },
});

export interface IconButtonProps
  extends Omit<React.ComponentProps<'button'>, 'aria-label'>,
    VariantProps<typeof iconButtonVariants> {
  /** Accessible name, also shown as the hover tooltip. Required: the button has no text. */
  label: string;
}

/** Icon-only button (close, more, nudge). The icon is the child. */
export function IconButton({ label, variant, size, type = 'button', title, className, ...props }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={title ?? label}
      className={cn(iconButtonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
