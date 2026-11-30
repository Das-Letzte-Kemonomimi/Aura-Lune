import React from 'react';
import { cn } from '../../utils/cn';
import { Badge } from './Badge';
import { Card } from './Card';
import { ChevronDown, ChevronUp } from './icons';
import { iconTileTones, type Tone } from './tones';

export interface StatTileDelta {
  /** Change against the previous period in percent; `null` hides the chip (nothing to compare with). */
  percent: number | null;
  /** The change as a sentence, for screen readers and the tooltip. */
  label: string;
}

export interface StatTileProps {
  tone: Tone;
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  /** A smaller line under the value. */
  hint?: string;
  delta?: StatTileDelta | null;
  /** `sm` for tiles inside a dialog. */
  size?: 'sm' | 'md';
  className?: string;
}

function DeltaChip({ delta }: { delta: StatTileDelta }) {
  if (delta.percent === null) return null;
  const { percent, label } = delta;
  const tone = percent > 0 ? 'green' : percent < 0 ? 'red' : 'neutral';
  return (
    <Badge tone={tone} size="xs" mono aria-label={label} title={label}>
      {percent > 0 && <ChevronUp size={10} aria-hidden="true" />}
      {percent < 0 && <ChevronDown size={10} aria-hidden="true" />}
      {percent === 0 ? '=' : `${Math.abs(percent)}%`}
    </Badge>
  );
}

/** One key figure: a tinted icon tile, a label, the value, an optional hint and a change chip. */
export const StatTile = React.memo(function StatTile({
  tone,
  icon,
  label,
  value,
  hint,
  delta,
  size = 'md',
  className,
}: StatTileProps) {
  const compact = size === 'sm';
  return (
    <Card
      padding="none"
      className={cn('flex items-center gap-3', compact ? 'rounded-xl px-3.5 py-3' : 'gap-3.5 rounded-2xl px-5 py-4.5', className)}
    >
      <div
        className={cn(
          'flex shrink-0 items-center justify-center rounded-xl',
          compact ? 'size-9' : 'size-11.5',
          iconTileTones[tone],
        )}
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-fg-muted">{label}</span>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn('font-extrabold text-fg wrap-break-word', compact ? 'text-md' : 'text-xl')}>{value}</span>
          {delta && <DeltaChip delta={delta} />}
        </div>
        {hint && <span className="mt-0.5 block truncate text-xxs text-fg-muted">{hint}</span>}
      </div>
    </Card>
  );
});
