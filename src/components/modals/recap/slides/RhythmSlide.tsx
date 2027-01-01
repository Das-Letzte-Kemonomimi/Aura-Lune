import React from 'react';
import { RadialClock } from '../../../charts/RadialClock';
import { busiestHour, derivePersonas } from '../../../../views/stats/recapModel';
import { personaTitle } from '../../../../views/stats/sections/personaLabels';
import { Headline, Poster } from './Poster';
import type { SlideProps } from './slideProps';

/** The listening style and the hours of the day behind it. */
export const RhythmSlide = React.memo(function RhythmSlide({ recap, loc, format }: SlideProps) {
  const { rhythm } = recap;
  const persona = derivePersonas(recap).at(0);
  const topHour = busiestHour(rhythm.by_hour);

  return (
    <Poster
      lead={persona ? loc.recapModal.personaLead : loc.recapModal.rhythmLead}
      art={
        <RadialClock
          label={loc.stats.clockLabel}
          tableHeaders={[loc.stats.tableHour, loc.stats.tableListening]}
          byHour={rhythm.by_hour}
          peakHour={topHour}
          centerLabel={topHour === null ? undefined : format.hour(topHour)}
          centerCaption={topHour === null ? undefined : loc.stats.peakHour}
          formatValue={format.time}
          className="w-[min(44vh,100%)] @xl:w-[min(66vh,100%)]"
        />
      }
    >
      {persona && <Headline text={personaTitle(loc, persona.key)} />}
      <p className="max-w-xl text-xl leading-snug font-bold">{format.peakSentence(rhythm)}</p>
    </Poster>
  );
});
