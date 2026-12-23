import React from 'react';
import { fmt } from '../../../../utils/fmt';
import { Fact, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export const SoundSlide = React.memo(function SoundSlide({ recap, loc }: SlideProps) {
  const { sound } = recap;
  const topDecade = [...sound.decades].sort((a, b) => b.plays - a.plays || a.decade - b.decade)[0];
  const facts: Array<[string, string]> = [];
  if (topDecade) facts.push([loc.recapModal.soundDecade, fmt(loc.stats.decadeName, topDecade.decade)]);
  if (sound.median_bpm !== null) facts.push([loc.recapModal.soundBpm, `${Math.round(sound.median_bpm)} BPM`]);
  if (sound.keys[0]) facts.push([loc.recapModal.soundKey, sound.keys[0].key]);

  return (
    <SlideLayout lead={loc.recapModal.soundLead}>
      <div className="grid w-full max-w-xl grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
        {facts.map(([label, value], i) => (
          <Fact key={label} label={label} value={value} step={1 + i * 3} />
        ))}
      </div>
    </SlideLayout>
  );
});
