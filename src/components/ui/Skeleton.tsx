import type React from 'react';
import { cn } from '../../utils/cn';

/**
 * Shimmering placeholder block of a view or panel that is still loading. Give it the size and radius
 * of what will stand there. Decorative: the frame around it says what is loading.
 */
export function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return <div aria-hidden="true" className={cn('skeleton-shimmer rounded-xl', className)} {...props} />;
}
