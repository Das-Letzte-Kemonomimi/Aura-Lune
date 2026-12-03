import React from 'react';
import { Button } from '../../../ui';
import { Play } from '../../../ui/icons';
import { fmt } from '../../../../utils/fmt';
import { Reveal } from '../stage/Kinetic';
import { Headline, Pill, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export interface TopTrackSlideProps extends SlideProps {
  onPlayTrackId?: (id: number) => void;
}

/** The #1 track, revealed big: the cover pops in, then the title, the artist and the play count. */
export const TopTrackSlide = React.memo(function TopTrackSlide({ recap, loc, format, onPlayTrackId }: TopTrackSlideProps) {
  const top = recap.tops.tracks[0];
  if (!top) return null;
  const repeat = recap.habits.on_repeat;
  const repeatedThisOne = repeat !== null && top.id !== null && repeat.track_id === top.id;

  return (
    <SlideLayout lead={loc.recapModal.topTrackLead}>
      {top.cover_path && (
        <Reveal effect="pop" step={1}>
          <img src={top.cover_path} alt="" className="size-60 rounded-3xl object-cover shadow-panel" />
        </Reveal>
      )}
      <Headline text={top.name} offset={4} className="text-6xl" />
      {top.subtitle && (
        <Reveal step={8}>
          <p className="text-2xl font-extrabold text-white/85">{top.subtitle}</p>
        </Reveal>
      )}
      <Pill step={10}>{fmt(loc.recapModal.topTrackPlays, format.number(top.plays))}</Pill>
      {repeatedThisOne && repeat && (
        <Reveal step={12}>
          <p className="text-ui text-white/80">{fmt(loc.recapModal.onRepeatNote, repeat.date, format.number(repeat.plays))}</p>
        </Reveal>
      )}
      {onPlayTrackId && top.id !== null && (
        <Reveal step={13} className="pointer-events-auto">
          <Button variant="primary" onClick={() => onPlayTrackId(top.id as number)}>
            <Play size={14} fill="currentColor" /> {loc.recapModal.playAgain}
          </Button>
        </Reveal>
      )}
    </SlideLayout>
  );
});
