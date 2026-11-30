import React from 'react';
import { fmt } from '../../../../utils/fmt';
import { Fact, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export const SoundSlide = React.memo(function SoundSlide({ recap, loc }: SlideProps) {
  const { sound, tops } = recap;
  const topDecade = [...sound.decades].sort((a, b) => b.plays - a.plays || a.decade - b.decade)[0];
  const facts: Array<[string, string]> = [];
  if (tops.genres[0]) facts.push([loc.recapModal.soundGenre, tops.genres[0].name]);
  if (topDecade) facts.push([loc.recapModal.soundDecade, fmt(loc.stats.decadeName, topDecade.decade)]);
  if (sound.avg_bpm !== null) facts.push([loc.recapModal.soundBpm, `${Math.round(sound.avg_bpm)} BPM`]);
  if (sound.keys[0]) facts.push([loc.recapModal.soundKey, sound.keys[0].key]);

  return (
    <SlideLayout lead={loc.recapModal.soundLead} tone="cyan">
      <div className="grid w-full max-w-md grid-cols-2 gap-3">
        {facts.map(([label, value]) => (
          <Fact key={label} label={label} value={value} />
        ))}
      </div>
    </SlideLayout>
  );
});
