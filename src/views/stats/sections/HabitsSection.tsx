import React from 'react';
import { ringSegmentPath } from '../../../components/charts/scale';
import { Card, type Tone } from '../../../components/ui';
import { Flame } from '../../../components/ui/icons';
import { textTones } from '../../../components/ui/tones';
import { useInView } from '../../../hooks/useInView';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { Figure, PanelHint, SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

/** The card grows with its neighbour in the row and spreads its blocks over the extra height. */
const FILL_CARD = 'flex flex-col';
const RING_CX = 50;
const RING_CY = 50;
const RING_INNER_R = 35;
const RING_OUTER_R = 45;

/** Circular radial gauge for a percentage habit metric, replacing flat progress bars. */
function HabitRingGauge({
  label,
  share,
  valueText,
  detail,
  tone,
  remainderTone,
}: {
  label: string;
  share: number;
  valueText: string;
  detail?: string;
  tone: Tone;
  remainderTone?: Tone;
}) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0));
  const displayDeg = clamped > 0 ? Math.max(3, clamped * 360) : 0;
  const [ringRef, inView] = useInView<HTMLDivElement>();

  return (
    <Card
      variant="inset"
      padding="none"
      className="flex flex-col items-center justify-center gap-3 px-3.5 py-5 text-center transition-[translate,border-color] duration-200 hover:border-line-accent motion-safe:hover:-translate-y-0.5"
      data-testid="habit-gauge"
      aria-label={`${label}: ${valueText}${detail ? ` (${detail})` : ''}`}
    >
      {/* `chart-frame` + `data-in-view` play the ring's entrance (see styles/utilities.css). */}
      <div ref={ringRef} className="chart-frame relative size-28 shrink-0" data-in-view={inView ? '' : undefined}>
        <svg viewBox="0 0 100 100" className="size-full" aria-hidden="true">
          <path
            d={ringSegmentPath(RING_CX, RING_CY, RING_INNER_R, RING_OUTER_R, 0, 360)}
            fill="currentColor"
            className={remainderTone ? cn(textTones[remainderTone], 'opacity-25') : 'text-white/10'}
          />
          {displayDeg > 0 && (
            <path
              d={ringSegmentPath(RING_CX, RING_CY, RING_INNER_R, RING_OUTER_R, 0, displayDeg)}
              fill="currentColor"
              className={cn('chart-mark chart-mark-radial', textTones[tone])}
            />
          )}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="chart-mark chart-mark-fade text-base font-extrabold text-fg tabular-nums">{valueText}</span>
        </div>
      </div>
      <div className="min-w-0">
        <div className="text-ui font-semibold text-fg">{label}</div>
        {detail && <div className="mt-0.5 text-xs text-fg-muted tabular-nums">{detail}</div>}
      </div>
    </Card>
  );
}

export const HabitsSection = React.memo(function HabitsSection({ recap, loc, format }: SectionProps) {
  const { habits } = recap;
  if (habits.sessions === 0 && recap.totals.plays === 0) {
    return (
      <SectionFrame icon={<Flame size={16} />} tone="red" title={loc.stats.habitsTitle} className={FILL_CARD}>
        <PanelHint>{loc.stats.topEmpty}</PanelHint>
      </SectionFrame>
    );
  }

  return (
    <SectionFrame icon={<Flame size={16} />} tone="red" title={loc.stats.habitsTitle} className={FILL_CARD}>
      <div className="flex flex-1 flex-col justify-between gap-4">
        <div className="grid grid-cols-3 gap-3">
          <Card variant="inset" padding="xs">
            <Figure label={loc.stats.sessions} value={format.number(habits.sessions)} />
          </Card>
          <Card variant="inset" padding="xs">
            <Figure label={loc.stats.avgSession} value={format.time(habits.avg_session_ms)} />
          </Card>
          <Card variant="inset" padding="xs">
            <Figure
              label={loc.stats.longestSession}
              value={habits.longest_session ? format.time(habits.longest_session.ms) : '–'}
            />
          </Card>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
          <HabitRingGauge
            label={loc.stats.skipRate}
            share={habits.skip_rate}
            tone="red"
            valueText={format.percent(habits.skip_rate)}
          />
          <HabitRingGauge
            label={loc.stats.completionRate}
            share={habits.completion_rate}
            tone="green"
            valueText={format.percent(habits.completion_rate)}
          />
          <HabitRingGauge
            label={loc.stats.shuffleShare}
            share={habits.shuffle_share}
            tone="pink"
            remainderTone="purple"
            valueText={format.percent(habits.shuffle_share)}
            detail={`${loc.stats.inOrderShare} ${format.percent(1 - habits.shuffle_share)}`}
          />
        </div>

        {(habits.most_skipped_track || habits.on_repeat) && (
          <Card variant="inset" padding="row">
            <dl className="flex flex-col gap-2 text-ui">
              {habits.most_skipped_track && (
                <div className="flex justify-between gap-3">
                  <dt className="text-fg-muted">{loc.stats.mostSkipped}</dt>
                  <dd className="min-w-0 truncate text-right text-fg">
                    {habits.most_skipped_track.title} · {fmt(loc.stats.skipsCount, habits.most_skipped_track.skips)}
                  </dd>
                </div>
              )}
              {habits.on_repeat && (
                <div className="flex justify-between gap-3">
                  <dt className="text-fg-muted">{loc.stats.onRepeat}</dt>
                  <dd className="min-w-0 truncate text-right text-fg">
                    {habits.on_repeat.title} ·{' '}
                    {fmt(loc.stats.onRepeatDetail, habits.on_repeat.plays, habits.on_repeat.date)}
                  </dd>
                </div>
              )}
            </dl>
          </Card>
        )}
      </div>
    </SectionFrame>
  );
});
