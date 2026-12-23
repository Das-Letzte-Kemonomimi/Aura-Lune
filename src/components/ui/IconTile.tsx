import type React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../utils/cn';
import { iconTileTones, type ToneOrNeutral } from './tones';

const iconTileVariants = cva('flex shrink-0 items-center justify-center', {
  variants: {
    size: {
      /** Section headings and stat tiles. */
      sm: 'size-9 rounded-lg',
      /** Dialog and view headings. */
      md: 'size-10 rounded-xl',
      /** Settings pages. */
      lg: 'size-11 rounded-2xl',
    },
    /** A hairline in the tile's own colour (page headings). */
    outlined: { true: 'border border-current/25', false: '' },
  },
  defaultVariants: { size: 'md', outlined: false },
});

export interface IconTileProps extends VariantProps<typeof iconTileVariants> {
  tone?: ToneOrNeutral;
  className?: string;
  children: React.ReactNode;
}

/** Tinted square holding the icon in front of a heading. Decorative: the heading names the section. */
export function IconTile({ tone = 'purple', size, outlined, className, children }: IconTileProps) {
  return (
    <span aria-hidden="true" className={cn(iconTileVariants({ size, outlined }), iconTileTones[tone], className)}>
      {children}
    </span>
  );
}
