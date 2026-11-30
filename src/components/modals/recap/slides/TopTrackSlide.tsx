import React from 'react';
import { Button } from '../../../ui';
import { Play } from '../../../ui/icons';
import { fmt } from '../../../../utils/fmt';
import { Headline, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export interface TopTrackSlideProps extends SlideProps {
  onPlayTrackId?: (id: number) => void;
}

export const TopTrackSlide = React.memo(function TopTrackSlide({ recap, loc, format, onPlayTrackId }: TopTrackSlideProps) {
  const top = recap.tops.tracks[0];
  if (!top) return null;
  const repeat = recap.habits.on_repeat;
  const repeatedThisOne = repeat !== null && top.id !== null && repeat.track_id === top.id;

  return (
    <SlideLayout lead={loc.recapModal.topTrackLead} tone="pink">
      {top.cover_path && <img src={top.cover_path} alt="" className="size-48 rounded-2xl object-cover shadow-panel" />}
      <Headline>{top.name}</Headline>
      {top.subtitle && <p className="text-md text-fg-secondary">{top.subtitle}</p>}
      <p className="text-xl font-bold text-accent-pink">{fmt(loc.recapModal.topTrackPlays, format.number(top.plays))}</p>
      {repeatedThisOne && repeat && (
        <p className="text-ui text-fg-muted">{fmt(loc.recapModal.onRepeatNote, repeat.date, format.number(repeat.plays))}</p>
      )}
      {onPlayTrackId && top.id !== null && (
        <Button variant="primary" className="pointer-events-auto mt-2" onClick={() => onPlayTrackId(top.id as number)}>
          <Play size={14} fill="currentColor" /> {loc.recapModal.playAgain}
        </Button>
      )}
    </SlideLayout>
  );
});
