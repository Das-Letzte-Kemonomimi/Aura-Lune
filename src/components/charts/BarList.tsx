import React from 'react';
import { useInView } from '../../hooks/useInView';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { Badge, CardOpenButton, CoverImage } from '../ui';
import { ChevronDown, ChevronUp } from '../ui/icons';
import { solidTones, type Tone } from '../ui/tones';
import type { RankMovement } from '../../views/stats/recapModel';

export interface RankChipLabels {
  /** Text of the chip for an entry that was not in the previous period's list. */
  new: string;
  /** Accessible name for a climb, e.g. "up {0} places"; the chip itself shows only the number. */
  up: (by: number) => string;
  down: (by: number) => string;
  same: string;
}

/** Small chip showing how a list entry moved against the previous period. */
export const RankChip = React.memo(function RankChip({
  movement,
  labels,
}: {
  movement: RankMovement;
  labels: RankChipLabels;
}) {
  switch (movement.kind) {
    case 'none':
      return null;
    case 'new':
      return (
        <Badge tone="pink" size="xs">
          {labels.new}
        </Badge>
      );
    case 'same':
      return (
        <Badge tone="neutral" size="xs" aria-label={labels.same}>
          =
        </Badge>
      );
    case 'up':
      return (
        <Badge tone="green" size="xs" mono aria-label={labels.up(movement.by)}>
          <ChevronUp size={14} aria-hidden="true" />
          {movement.by}
        </Badge>
      );
    case 'down':
      return (
        <Badge tone="neutral" size="xs" mono aria-label={labels.down(movement.by)}>
          <ChevronDown size={14} aria-hidden="true" />
          {movement.by}
        </Badge>
      );
  }
});

export interface BarListItem {
  key: string | number;
  label: string;
  /** A second line, for example the artist of a track. */
  sublabel?: string | null;
  /** Bar length is relative to the largest `value` in the list. */
  value: number;
  /** The value as text, already formatted ("12 plays"). */
  display: string;
  /** Cover URL; the row reserves no space for a thumbnail when no item has one. */
  coverUrl?: string | null;
  movement?: RankMovement;
  /** What a click anywhere on the row does; without it the row is plain text. */
  onSelect?: () => void;
  /** Accessible name of that action, the row's label by default. */
  selectLabel?: string;
  /** Buttons at the end of the row (details), each with its own click. */
  actions?: React.ReactNode;
}

interface BarListProps {
  /** Accessible name of the list. */
  label: string;
  items: readonly BarListItem[];
  tone?: Tone;
  rankChipLabels?: RankChipLabels;
  /** Round covers are for people (artists). */
  coverShape?: 'square' | 'round';
  className?: string;
}

/** A ranked list with proportional bars, optional covers and rank movement. Plain text, so no extra table is needed. */
export const BarList = React.memo(function BarList({
  label,
  items,
  tone = 'pink',
  rankChipLabels,
  coverShape = 'square',
  className,
}: BarListProps) {
  const [listRef, inView] = useInView<HTMLOListElement>();
  const max = items.reduce((m, item) => Math.max(m, item.value), 0);
  const hasCovers = items.some((item) => item.coverUrl);

  return (
    // `chart-frame` + `data-in-view` start the bars' entrance like a ChartFrame does (see styles/utilities.css).
    <ol
      ref={listRef}
      aria-label={label}
      data-in-view={inView ? '' : undefined}
      className={cn('chart-frame -my-1 flex flex-col', className)}
    >
      {items.map((item, index) => (
        <li
          key={item.key}
          className={cn('chart-row relative -mx-1.5 flex items-center gap-3 rounded-lg px-1.5 py-1', item.onSelect && 'hover:bg-white/5')}
        >
          {item.onSelect && <CardOpenButton label={item.selectLabel ?? item.label} onClick={item.onSelect} />}
          <span className="w-5 shrink-0 text-right font-mono text-xs text-fg-muted tabular-nums">{index + 1}</span>
          {hasCovers && (
            <span
              className={cn(
                'size-9 shrink-0 overflow-hidden border border-line bg-cover-placeholder',
                coverShape === 'round' ? 'rounded-full' : 'rounded-lg',
              )}
            >
              <CoverImage src={item.coverUrl} loading="lazy" className="size-full object-cover" />
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-ui font-semibold text-fg">
                {item.label}
                {item.sublabel && <span className="ml-2 text-xs font-normal text-fg-muted">{item.sublabel}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {item.movement && rankChipLabels && <RankChip movement={item.movement} labels={rankChipLabels} />}
                <span className="text-xs text-fg-secondary tabular-nums">{item.display}</span>
              </span>
            </span>
            <span className="h-1.5 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
              <span
                className={cn('chart-mark chart-mark-grow-x chart-row-bar block h-full rounded-full', solidTones[tone])}
                style={{
                  width: `${max > 0 ? Math.max(2, (item.value / max) * 100) : 0}%`,
                  ...cssVars({ '--i': index, '--stagger': '40ms' }),
                }}
              />
            </span>
          </span>
          {item.actions && <span className="relative z-2 flex shrink-0 items-center gap-1">{item.actions}</span>}
        </li>
      ))}
    </ol>
  );
});
