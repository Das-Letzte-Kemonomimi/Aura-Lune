import React from 'react';
import { RadialClock } from '../../../charts';
import { Badge } from '../../../ui';
import { fmt } from '../../../../utils/fmt';
import { derivePersonas } from '../../../../views/stats/recapModel';
import { personaTitle, personaValue } from '../../../../views/stats/sections/personaLabels';
import { Headline, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export const RhythmSlide = React.memo(function RhythmSlide({ recap, loc, format }: SlideProps) {
  const { rhythm } = recap;
  const persona = derivePersonas(recap)[0];
  const peak =
    rhythm.peak_hour !== null && rhythm.peak_weekday !== null
      ? fmt(loc.stats.peakSentence, format.hour(rhythm.peak_hour), format.weekdays.long[rhythm.peak_weekday])
      : null;
  const Icon = persona?.icon;

  return (
    <SlideLayout lead={loc.recapModal.rhythmLead} tone="purple">
      <RadialClock
        label={loc.stats.clockLabel}
        tableHeaders={[loc.stats.tableHour, loc.stats.tableListening]}
        byHour={rhythm.by_hour}
        peakHour={rhythm.peak_hour}
        centerLabel={rhythm.peak_hour === null ? undefined : format.hour(rhythm.peak_hour)}
        centerCaption={rhythm.peak_hour === null ? undefined : loc.stats.peakHour}
        formatValue={format.time}
        className="w-64"
      />
      {peak && <p className="max-w-sm text-md text-fg-secondary">{peak}</p>}
      {persona && Icon && (
        <div className="mt-2 flex flex-col items-center gap-1.5">
          <p className="text-xs font-semibold text-fg-muted">{loc.recapModal.personaLead}</p>
          <Headline className="text-3xl">{personaTitle(loc, persona.key)}</Headline>
          <Badge tone={persona.tone} size="sm">
            <Icon size={13} aria-hidden="true" /> {personaValue(persona, format)}
          </Badge>
        </div>
      )}
    </SlideLayout>
  );
});
