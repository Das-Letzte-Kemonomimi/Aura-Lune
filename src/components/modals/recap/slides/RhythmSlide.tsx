import React from 'react';
import { RadialClock } from '../../../charts';
import { busiestHour, derivePersonas } from '../../../../views/stats/recapModel';
import { personaTitle, personaValue } from '../../../../views/stats/sections/personaLabels';
import { Reveal } from '../stage/Kinetic';
import { Headline, Pill, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

/** When the listener plays music, then the listening style it adds up to, revealed as a title. */
export const RhythmSlide = React.memo(function RhythmSlide({ recap, loc, format }: SlideProps) {
  const { rhythm } = recap;
  const persona = derivePersonas(recap)[0];
  const peak = format.peakSentence(rhythm);
  const topHour = busiestHour(rhythm.by_hour);
  const Icon = persona?.icon;

  return (
    <SlideLayout lead={loc.recapModal.rhythmLead}>
      <Reveal effect="pop" step={1}>
        <RadialClock
          label={loc.stats.clockLabel}
          tableHeaders={[loc.stats.tableHour, loc.stats.tableListening]}
          byHour={rhythm.by_hour}
          peakHour={topHour}
          centerLabel={topHour === null ? undefined : format.hour(topHour)}
          centerCaption={topHour === null ? undefined : loc.stats.peakHour}
          formatValue={format.time}
          onColour
          className="w-72"
        />
      </Reveal>
      {peak && (
        <Reveal step={4}>
          <p className="max-w-md text-xl font-bold text-white">{peak}</p>
        </Reveal>
      )}
      {persona && Icon && (
        <div className="mt-1 flex flex-col items-center gap-2">
          <Reveal step={7}>
            <p className="text-md font-bold tracking-[0.3em] text-white/90 uppercase">{loc.recapModal.personaLead}</p>
          </Reveal>
          <Headline text={personaTitle(loc, persona.key)} offset={8} className="text-6xl" />
          <Pill step={11}>
            <Icon size={16} aria-hidden="true" className="icon-inline" /> {personaValue(persona, format)}
          </Pill>
        </div>
      )}
    </SlideLayout>
  );
});
