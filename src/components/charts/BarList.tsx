import React from 'react';
import { useInView } from '../../hooks/useInView';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { Badge } from '../ui';
import { CoverImage } from '../ui/CoverImage';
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
          <ChevronUp size={10} aria-hidden="true" />
          {movement.by}
        </Badge>
      );
    case 'down':
      return (
        <Badge tone="neutral" size="xs" mono aria-label={labels.down(movement.by)}>
          <ChevronDown size={10} aria-hidden="true" />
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
  /** Buttons at the end of the row (play, details); kept outside the row button when `onSelect` is set. */
  actions?: React.ReactNode;
}

export interface BarListProps {
  /** Accessible name of the list. */
  label: string;
  items: readonly BarListItem[];
  tone?: Tone;
  rankChipLabels?: RankChipLabels;
  className?: string;
  /** Called with an item's key when its row is activated; rows are plain text without it. */
  onSelect?: (key: BarListItem['key']) => void;
}

/** A ranked list with proportional bars, optional covers and rank movement. Plain text, so no extra table is needed. */
export const BarList = React.memo(function BarList({
  label,
  items,
  tone = 'pink',
  rankChipLabels,
  className,
  onSelect,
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
      {items.map((item, index) => {
        const body = (
          <>
            <span className="w-5 shrink-0 text-right font-mono text-xs text-fg-muted tabular-nums">{index + 1}</span>
            {hasCovers && (
              <CoverImage
                src={item.coverUrl}
                loading="lazy"
                className="size-9 shrink-0 rounded-md object-cover"
                fallback={<span className="size-9 shrink-0 rounded-md bg-white/8" aria-hidden="true" />}
              />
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
          </>
        );
        return (
          <li
            key={item.key}
            className="chart-row -mx-1.5 flex items-center gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-white/5"
          >
            {onSelect ? (
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left"
                onClick={() => onSelect(item.key)}
              >
                {body}
              </button>
            ) : (
              <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
            )}
            {item.actions && <span className="flex shrink-0 items-center gap-1">{item.actions}</span>}
          </li>
        );
      })}
    </ol>
  );
});
