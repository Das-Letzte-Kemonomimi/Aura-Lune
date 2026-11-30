import React from 'react';
import { derivePersonas } from '../../../../views/stats/recapModel';
import { personaTitle } from '../../../../views/stats/sections/personaLabels';
import { Fact, Headline, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export interface SummarySlideProps extends SlideProps {
  /** The range title, printed on the card. */
  title: string;
}

/** The compact card of the best facts; the one to share. */
export const SummarySlide = React.memo(function SummarySlide({ recap, loc, format, title }: SummarySlideProps) {
  const { totals, tops, habits, sound } = recap;
  const persona = derivePersonas(recap)[0];
  const facts: Array<[string, string]> = [
    [loc.recapModal.minutesUnit, format.number(Math.round(totals.listened_ms / 60_000))],
    [loc.stats.kpiPlays, format.number(totals.plays)],
    [loc.stats.kpiArtists, format.number(totals.distinct_artists)],
  ];
  if (tops.artists[0]) facts.push([loc.recapModal.topArtistLead, tops.artists[0].name]);
  if (tops.tracks[0]) facts.push([loc.recapModal.topTrackLead, tops.tracks[0].name]);
  if (habits.longest_streak_days > 0) facts.push([loc.stats.kpiStreak, format.days(habits.longest_streak_days)]);
  if (sound.avg_bpm !== null) facts.push([loc.recapModal.soundBpm, `${Math.round(sound.avg_bpm)} BPM`]);
  if (persona) facts.push([loc.recapModal.personaLead, personaTitle(loc, persona.key)]);

  return (
    <SlideLayout lead={loc.recapModal.summaryLead} tone="pink">
      <div className="flex w-full max-w-lg flex-col gap-4 rounded-2xl border border-line-accent bg-linear-135 from-accent-purple/25 to-accent-pink/20 p-6 shadow-panel">
        <Headline className="text-3xl">{title}</Headline>
        <div className="grid grid-cols-2 gap-3">
          {facts.map(([label, value]) => (
            <Fact key={label} label={label} value={value} />
          ))}
        </div>
      </div>
    </SlideLayout>
  );
});
