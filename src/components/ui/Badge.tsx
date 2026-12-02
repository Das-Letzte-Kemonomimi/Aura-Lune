import type React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../utils/cn';
import { badgeTones, type ToneOrNeutral } from './tones';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-md font-semibold whitespace-nowrap', {
  variants: {
    size: {
      xs: 'px-1.5 py-0.5 text-2xs',
      sm: 'px-2 py-0.5 text-xxs',
      /** Readouts beside controls (time, BPM, key) and hero metadata. */
      md: 'px-2.5 py-1 text-xs',
    },
    /** `pill` for counters and status tags that sit among round controls. */
    shape: { rounded: '', pill: 'rounded-full' },
    /** Monospace digits for readouts (dB, Hz, BPM). */
    mono: { true: 'font-mono tabular-nums', false: '' },
  },
  defaultVariants: { size: 'sm', mono: false, shape: 'rounded' },
});

export interface BadgeProps extends React.ComponentProps<'span'>, VariantProps<typeof badgeVariants> {
  tone?: ToneOrNeutral;
}

/** Small read-only pill: a status, a format, a value readout. */
export function Badge({ tone = 'neutral', size, mono, shape, className, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ size, mono, shape }), badgeTones[tone], className)} {...props} />;
}

export interface UpdateBadgeProps extends React.ComponentProps<'span'> {
  /** Short badge label (e.g. "Update"). */
  label: React.ReactNode;
}

/** Compact green pill marking an available or ready-to-apply update. */
export function UpdateBadge({ label, className, ...props }: UpdateBadgeProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex items-center justify-center rounded-full border border-accent-green/50 bg-ink/95 px-1.5 py-0.5 text-2xs leading-none font-bold text-accent-green shadow-halo-sm shadow-accent-green/35',
        className,
      )}
      {...props}
    >
      {label}
    </span>
  );
}

export interface KbdProps extends React.ComponentProps<'kbd'> {
  /** `xs` for inline hints (palette footer), `sm` for shortcut lists. */
  size?: 'xs' | 'sm';
}

/** A key or key combination ("Ctrl + F"). */
export function Kbd({ size = 'sm', className, ...props }: KbdProps) {
  return (
    <kbd
      className={cn(
        'rounded-md border border-line bg-white/8 font-mono font-bold whitespace-nowrap',
        size === 'sm' ? 'px-2 py-0.5 text-xs text-accent-pink' : 'px-1.5 py-0.5 text-2xs text-fg-secondary',
        className,
      )}
      {...props}
    />
  );
}
