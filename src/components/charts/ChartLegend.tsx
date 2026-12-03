import { cn } from '../../utils/cn';
import type { ToneOrNeutral } from '../ui';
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
export function ChartLegend({
  items,
  compact = false,
  className,
}: {
  items: readonly ChartLegendItem[];
  compact?: boolean;
  className?: string;
}) {
  if (compact) {
    return (
      <ul className={cn('flex flex-wrap justify-center gap-1.5', className)} aria-hidden="true">
        {items.map((item) => (
          <li
            key={item.key}
            className="inline-flex items-center gap-1.5 rounded-md border border-line/60 bg-white/[0.03] px-2 py-0.5 text-xxs"
          >
            <span className={cn('size-2 shrink-0 rounded-full bg-current', textTones[item.tone])} />
            <span className="max-w-28 truncate text-fg-secondary">{item.label}</span>
            <span className="font-semibold text-fg tabular-nums">{item.value}</span>
            {item.share && <span className="text-fg-muted tabular-nums">{item.share}</span>}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <ul className={cn('flex flex-col gap-1.5', className)} aria-hidden="true">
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
