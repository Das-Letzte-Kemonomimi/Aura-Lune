import React from 'react';
import { ProgressBar } from '../../../components/ui';
import { Flame } from '../../../components/ui/icons';
import type { Tone } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';
import { Figure, PanelHint, SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

/** The card grows with its neighbour in the row and spreads its blocks over the extra height. */
const FILL_CARD = 'flex flex-col px-5.5 py-5';

/** A labelled share with a bar. */
function ShareRow({ label, share, tone, text }: { label: string; share: number; tone: Tone; text: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between gap-2 text-ui">
        <span className="text-fg-secondary">{label}</span>
        <span className="font-semibold text-fg tabular-nums">{text}</span>
      </div>
      <ProgressBar value={share * 100} tone={tone} label={label} />
    </div>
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
      <div className="flex flex-1 flex-col justify-between gap-6">
        <div className="grid grid-cols-3 gap-3">
          <Figure label={loc.stats.sessions} value={format.number(habits.sessions)} />
          <Figure label={loc.stats.avgSession} value={format.time(habits.avg_session_ms)} />
          <Figure
            label={loc.stats.longestSession}
            value={habits.longest_session ? format.time(habits.longest_session.ms) : '–'}
          />
        </div>
        <div className="flex flex-col gap-3">
          <ShareRow label={loc.stats.skipRate} share={habits.skip_rate} tone="red" text={format.percent(habits.skip_rate)} />
          <ShareRow
            label={loc.stats.completionRate}
            share={habits.completion_rate}
            tone="green"
            text={format.percent(habits.completion_rate)}
          />
          <ShareRow
            label={loc.stats.shuffleShare}
            share={habits.shuffle_share}
            tone="pink"
            text={`${format.percent(habits.shuffle_share)} · ${loc.stats.inOrderShare} ${format.percent(1 - habits.shuffle_share)}`}
          />
        </div>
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
                {habits.on_repeat.title} · {fmt(loc.stats.onRepeatDetail, habits.on_repeat.plays, habits.on_repeat.date)}
              </dd>
            </div>
          )}
        </dl>
      </div>
    </SectionFrame>
  );
});
