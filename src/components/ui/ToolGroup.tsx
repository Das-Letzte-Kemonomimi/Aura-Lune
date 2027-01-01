import type React from 'react';
import { cn } from '../../utils/cn';

interface ToolGroupProps extends Omit<React.ComponentProps<'div'>, 'aria-label'> {
  /** Accessible name of the group. */
  label?: string;
}

/**
 * Dark inset container that holds a row or column of related controls (nav items, transport buttons).
 * It has no border: it nearly always sits inside a panel or bar that has one.
 */
export function ToolGroup({ label, role = 'group', className, ...props }: ToolGroupProps) {
  return <div role={role} aria-label={label} className={cn('rounded-2xl bg-black/25 p-1', className)} {...props} />;
}
