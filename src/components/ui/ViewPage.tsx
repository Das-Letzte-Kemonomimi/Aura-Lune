import type React from 'react';
import { cn } from '../../utils/cn';

/** Column that every main tab renders in: one gap between panels, room below the last one, a short fade-in. */
export function ViewPage({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-5 pb-6 motion-safe:animate-fade-in', className)} {...props} />;
}
