import type React from 'react';
import { usePresenceList } from '../../hooks/usePresence';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';

interface LeavingListProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string | number;
  /** Gap between the rows as a CSS length; a removed row gives it back as well. */
  gap?: string;
  className?: string;
  children: (item: T) => React.ReactNode;
}

/** Column of a few rows in which a removed row fades out and then closes its gap. Not for virtualised lists. */
export function LeavingList<T>({ items, keyOf, gap = '0.5rem', className, children }: LeavingListProps<T>) {
  const shown = usePresenceList(items, keyOf);
  return (
    <div className={cn('flex flex-col gap-(--row-gap)', className)} style={cssVars({ '--row-gap': gap })}>
      {shown.map(({ key, item, leaving }) => (
        <div key={key} inert={leaving} className={cn('grid shrink-0 grid-cols-[minmax(0,1fr)]', leaving && 'animate-collapse *:overflow-hidden')}>
          <div className="min-h-0">{children(item)}</div>
        </div>
      ))}
    </div>
  );
}
