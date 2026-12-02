import { cn } from '../../utils/cn';
import type { ToneOrNeutral } from '../ui/tones';
import { textTones } from '../ui/tones';

export interface ChartLegendItem {
  key: string;
  label: string;
  /** The formatted value ("3 h 20 min"). */
  value: string;
  /** Share of the whole as a ready text ("42%"); skipped when absent. */
  share?: string;
  tone: ToneOrNeutral;
}

/** A colour key with the numbers next to it, so a chart can be read without hovering. */
export function ChartLegend({ items, className }: { items: readonly ChartLegendItem[]; className?: string }) {
  return (
    <ul className={cn('flex list-none flex-col gap-1.5', className)} aria-hidden="true">
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-2 text-xs">
          <span className={cn('size-2.5 shrink-0 rounded-sm bg-current', textTones[item.tone])} />
          <span className="min-w-0 flex-1 truncate text-fg-secondary">{item.label}</span>
          <span className="font-semibold text-fg tabular-nums">{item.value}</span>
          {item.share && <span className="w-9 text-right text-fg-muted tabular-nums">{item.share}</span>}
        </li>
      ))}
    </ul>
  );
}
