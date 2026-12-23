import React from 'react';
import { Flame } from '../../../ui/icons';
import { Reveal } from '../stage/Kinetic';
import { BigNumber, Fact, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

/** The longest streak as the headline figure, the other habits as facts underneath. */
export const HabitsSlide = React.memo(function HabitsSlide({ recap, loc, format }: SlideProps) {
  const { habits, totals } = recap;
  const streak = habits.longest_streak_days;
  return (
    <SlideLayout lead={loc.recapModal.habitsLead}>
      {streak > 0 && (
        <>
          <Reveal effect="pop" step={1}>
            <Flame size={56} fill="currentColor" aria-hidden="true" className="text-accent-amber" />
          </Reveal>
          <BigNumber value={format.number(streak)} unit={loc.recapModal.streakUnit} step={2} />
        </>
      )}
      <div className="grid w-full max-w-md grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
        {habits.longest_session && <Fact label={loc.stats.longestSession} value={format.time(habits.longest_session.ms)} step={6} />}
        {totals.has_baseline && totals.new_tracks > 0 && <Fact label={loc.stats.kpiDiscoveries} value={format.number(totals.new_tracks)} step={7} />}
        {habits.sessions > 0 && <Fact label={loc.stats.sessions} value={format.number(habits.sessions)} step={8} />}
      </div>
    </SlideLayout>
  );
});
